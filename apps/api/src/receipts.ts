import { settleCategory } from './categories.ts';
import { fillNames, insertItems, itemKey, ITEMS, learnNames } from './items.ts';
import { addAlias, resolveMerchant } from './merchants.ts';
import { FROM, SUMMARY } from './search.ts';
import type { Bucket, Database, Env, NewReceipt, ReceiptDetail, ReceiptFields, ReceiptFile, ReceiptItem, SourceInfo, Statement } from './types.ts';

const EXPORT_PAGE_SIZE = 20;

const DETAIL = `${SUMMARY}, r.n, r.merchant_text AS merchantText, r.purchase_time AS purchaseTime, r.subtotal_minor AS subtotalMinor,
  r.tax_minor AS taxMinor, r.store_number AS storeNumber, r.address, r.category_id AS categoryId, r.fuel_minor AS fuelMinor,
  r.gallons_milli AS gallonsMilli, r.gallon_price_milli AS gallonPriceMilli, r.notes, r.ocr_text AS ocrText, r.recognition, r.updated_at AS updatedAt, ${ITEMS}`;

type Row = Record<string, unknown>;

async function detail(db: Database, row: Row): Promise<ReceiptDetail> {
  const [files, sources] = await Promise.all([
    db
      .prepare(
        `SELECT id, kind, page, part, sha256, mime, bytes, width, height, source_id AS sourceId, source_page AS sourcePage, crop
         FROM receipt_files WHERE receipt_id = ? ORDER BY kind, page, part`,
      )
      .bind(row.id)
      .all(),
    db
      .prepare('SELECT DISTINCT s.id, s.sha256, s.name, s.mime, s.bytes FROM sources s JOIN receipt_files f ON f.source_id = s.id WHERE f.receipt_id = ?')
      .bind(row.id)
      .all<SourceInfo>(),
  ]);
  const { n: _n, recognition, items, ...rest } = row;
  return {
    ...rest,
    recognition: JSON.parse(String(recognition)),
    items: JSON.parse(String(items)),
    files: files.results.map((file) => ({ ...file, crop: typeof file.crop === 'string' ? JSON.parse(file.crop) : null })),
    sources: sources.results,
  } as unknown as ReceiptDetail;
}

export async function getReceipt(db: Database, id: string): Promise<ReceiptDetail | null> {
  const row = await db.prepare(`SELECT ${DETAIL} ${FROM} WHERE r.id = ? AND r.status = 'saved'`).bind(id).first();
  return row && detail(db, row);
}

const history = (db: Database, id: string, action: string, changes: unknown, now: string): Statement =>
  db.prepare('INSERT INTO receipt_history (receipt_id, action, changes, at) VALUES (?, ?, ?, ?)').bind(id, action, JSON.stringify(changes), now);

const objectKey = (receiptId: string, file: ReceiptFile): string => `receipts/${receiptId}/${file.kind}/${file.id}.${file.kind === 'ocr' ? 'json' : 'jpg'}`;

/** Registers a receipt before its files are uploaded. Repeating it after a lost response is safe. */
export async function startReceipt(env: Env, id: string, receipt: NewReceipt, now: string): Promise<{ saved: boolean; missing: string[] }> {
  const db = env.DB;
  const current = await db.prepare('SELECT status, created_at AS createdAt FROM receipts WHERE id = ?').bind(id).first<{ status: string; createdAt: string }>();
  if (current?.status === 'saved') return { saved: true, missing: [] };
  const { results: old } = await db
    .prepare('SELECT id, sha256, object_key AS key FROM receipt_files WHERE receipt_id = ? AND uploaded = 1')
    .bind(id)
    .all<{ id: string; sha256: string; key: string }>();
  const kept = new Set(old.filter((o) => receipt.files.some((f) => f.id === o.id && f.sha256 === o.sha256)).map((o) => o.id));
  const merchantId = await resolveMerchant(db, receipt.merchant);
  if (merchantId && receipt.alias) await addAlias(db, merchantId, receipt.alias);
  const categoryId = await settleCategory(db, merchantId, receipt);
  const items = await fillNames(db, merchantId, receipt.items);
  await db.batch([
    db.prepare('DELETE FROM receipt_files WHERE receipt_id = ?').bind(id),
    db.prepare('DELETE FROM receipts WHERE id = ?').bind(id),
    db
      .prepare(
        `INSERT INTO receipts (id, merchant_id, merchant_text, purchase_date, purchase_time, currency, total_minor, subtotal_minor, tax_minor,
           store_number, address, category_id, fuel_minor, gallons_milli, gallon_price_milli, notes, kind, ocr_text, recognition, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id, merchantId, receipt.merchantText, receipt.purchaseDate, receipt.purchaseTime, receipt.currency, receipt.totalMinor, receipt.subtotalMinor,
        receipt.taxMinor, receipt.storeNumber, receipt.address, categoryId, receipt.fuelMinor, receipt.gallonsMilli, receipt.gallonPriceMilli, receipt.notes, receipt.kind, receipt.ocrText, JSON.stringify(receipt.recognition), current?.createdAt ?? now, now,
      ),
    insertItems(db, [{ id, items }]),
    // Receipts split from one scan share its source.
    ...receipt.sources.map((s) =>
      db.prepare('INSERT INTO sources (id, sha256, name, mime, bytes) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING').bind(s.id, s.sha256, s.name, s.mime, s.bytes),
    ),
    ...receipt.files.map((f) =>
      db
        .prepare(
          `INSERT INTO receipt_files (id, receipt_id, kind, page, part, object_key, sha256, mime, bytes, width, height, source_id, source_page, crop, uploaded)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          f.id, id, f.kind, f.page, f.part, objectKey(id, f), f.sha256, f.mime, f.bytes, f.width, f.height, f.sourceId, f.sourcePage,
          f.crop && JSON.stringify(f.crop), kept.has(f.id) ? 1 : 0,
        ),
    ),
  ]);
  await learnNames(db, merchantId, receipt.items, now);
  const unused = old.filter((o) => !kept.has(o.id)).map((o) => o.key);
  if (unused.length) await env.IMAGES.delete(unused);
  return { saved: false, missing: receipt.files.filter((f) => !kept.has(f.id)).map((f) => f.id) };
}

/** Makes the receipt visible once every file has arrived. */
export async function completeReceipt(db: Database, id: string, now: string): Promise<{ receipt: ReceiptDetail } | { missing: string[] } | null> {
  const current = await db.prepare('SELECT status FROM receipts WHERE id = ?').bind(id).first<{ status: string }>();
  if (!current) return null;
  if (current.status === 'pending') {
    const { results } = await db.prepare('SELECT id FROM receipt_files WHERE receipt_id = ? AND uploaded = 0').bind(id).all<{ id: string }>();
    if (results.length) return { missing: results.map((f) => f.id) };
    await db.batch([
      db.prepare(`UPDATE receipts SET status = 'saved', updated_at = ? WHERE id = ?`).bind(now, id),
      history(db, id, 'created', {}, now),
    ]);
  }
  const receipt = await getReceipt(db, id);
  return receipt && { receipt };
}

const EDITABLE: (keyof ReceiptFields)[] = ['merchant', 'purchaseDate', 'purchaseTime', 'currency', 'totalMinor', 'subtotalMinor', 'taxMinor', 'storeNumber', 'address', 'categoryId', 'fuelMinor', 'gallonsMilli', 'gallonPriceMilli', 'notes', 'kind'];

/** Saves an edit made from revision `base`. `conflict` is the current receipt when it was changed elsewhere first. */
export async function updateReceipt(
  db: Database,
  id: string,
  base: number,
  fields: ReceiptFields,
  /** Undefined leaves them as they are. */
  items: ReceiptItem[] | undefined,
  alias: string | undefined,
  now: string,
): Promise<{ receipt: ReceiptDetail } | { conflict: ReceiptDetail } | null> {
  const current = await getReceipt(db, id);
  if (!current) return null;
  if (current.revision !== base) return { conflict: current };
  const merchantId = await resolveMerchant(db, fields.merchant);
  if (merchantId && alias) await addAlias(db, merchantId, alias);
  const categoryId = await settleCategory(db, merchantId, fields);
  const update = db
    .prepare(
      `UPDATE receipts SET merchant_id = ?, purchase_date = ?, purchase_time = ?, currency = ?, total_minor = ?, subtotal_minor = ?, tax_minor = ?,
         store_number = ?, address = ?, category_id = ?, fuel_minor = ?, gallons_milli = ?, gallon_price_milli = ?, notes = ?, kind = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?`,
    )
    .bind(
      merchantId, fields.purchaseDate, fields.purchaseTime, fields.currency, fields.totalMinor, fields.subtotalMinor, fields.taxMinor,
      fields.storeNumber, fields.address, categoryId, fields.fuelMinor, fields.gallonsMilli, fields.gallonPriceMilli, fields.notes, fields.kind, now, id, base,
    );
  // Only when the update above was done, which gives the receipt this revision and time.
  const isUpdated = 'SELECT 1 FROM receipts WHERE id = ? AND revision = ? AND updated_at = ?';
  const changed = JSON.stringify(items ?? current.items) !== JSON.stringify(current.items);
  const [updated] = await db.batch([
    update,
    ...(items && changed
      ? [db.prepare(`DELETE FROM receipt_items WHERE receipt_id = ? AND EXISTS (${isUpdated})`).bind(id, id, base + 1, now), insertItems(db, [{ id, items }], { sql: isUpdated, values: [id, base + 1, now] })]
      : []),
  ]);
  const receipt = await getReceipt(db, id);
  if (!receipt) return null;
  if (!updated!.meta.changes) return { conflict: receipt };
  // An older name that was left alone must not replace a newer one.
  const isKept = (item: ReceiptItem) => merchantId === current.merchantId && current.items.some((old) => old.name === item.name && !old.suggested && itemKey(old) === itemKey(item));
  if (items) await learnNames(db, merchantId, items.filter((item) => !isKept(item)), now);
  const changes: Record<string, unknown> = Object.fromEntries(EDITABLE.filter((k) => current[k] !== receipt[k]).map((k) => [k, [current[k], receipt[k]]]));
  if (changed) changes.items = [current.items, receipt.items];
  if (Object.keys(changes).length) await history(db, id, 'edited', changes, now).run();
  return { receipt };
}

export async function setDeleted(db: Database, id: string, deleted: boolean, now: string): Promise<boolean> {
  const { meta } = await db
    .prepare(`UPDATE receipts SET deleted_at = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND status = 'saved' AND deleted_at IS ${deleted ? '' : 'NOT '}NULL`)
    .bind(deleted ? now : null, now, id)
    .run();
  if (!meta.changes) return (await getReceipt(db, id)) !== null;
  await history(db, id, deleted ? 'moved to trash' : 'restored', {}, now).run();
  return true;
}

/** Permanently removes a receipt that is already in the trash. */
export async function purgeReceipt(db: Database, images: Bucket, id: string): Promise<boolean> {
  const receipt = await db.prepare('SELECT id FROM receipts WHERE id = ? AND deleted_at IS NOT NULL').bind(id).first();
  if (!receipt) return false;
  const { results } = await db.prepare('SELECT object_key AS key FROM receipt_files WHERE receipt_id = ?').bind(id).all<{ key: string }>();
  if (results.length) await images.delete(results.map((f) => f.key));
  await db.batch([
    db.prepare('DELETE FROM receipt_files WHERE receipt_id = ?').bind(id),
    db.prepare('DELETE FROM receipt_history WHERE receipt_id = ?').bind(id),
    db.prepare('DELETE FROM receipts WHERE id = ?').bind(id),
    db.prepare('DELETE FROM sources WHERE NOT EXISTS (SELECT 1 FROM receipt_files f WHERE f.source_id = sources.id)'),
  ]);
  return true;
}

/** Complete records in a stable order, for an export assembled in the browser. */
export async function exportPage(db: Database, after: number): Promise<{ receipts: ReceiptDetail[]; next: number | null }> {
  const { results } = await db
    .prepare(`SELECT ${DETAIL} ${FROM} WHERE r.status = 'saved' AND r.n > ? ORDER BY r.n LIMIT ${EXPORT_PAGE_SIZE}`)
    .bind(after)
    .all<Row & { n: number }>();
  return {
    receipts: await Promise.all(results.map((row) => detail(db, row))),
    next: results.length === EXPORT_PAGE_SIZE ? results.at(-1)!.n : null,
  };
}
