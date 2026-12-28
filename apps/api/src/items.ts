import { findMerchant } from './merchants.ts';
import { suggestNames } from './names.ts';
import type { Database, Env, ItemName, Purchase, ReceiptItem, Statement } from './types.ts';

const textKey = (text: string) => text.normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
/** Which lines of a store are the same product: by its code, or else its shorthand. */
export const itemKey = ({ code, text }: Pick<ReceiptItem, 'code' | 'text'>): string => (code ? `#${code}` : textKey(text));

/** The items of `r` as JSON, so that many receipts need only one query. */
export const ITEMS = `(SELECT json_group_array(json_object('text', i.text, 'code', i.code, 'name', i.name, 'suggested', json(CASE WHEN i.suggested THEN 'true' ELSE 'false' END),
    'quantityMilli', i.quantity_milli, 'unit', i.unit, 'minor', i.minor))
  FROM (SELECT * FROM receipt_items WHERE receipt_id = r.id ORDER BY position) i) AS items`;

// One statement for all, because a free Worker may only run 50 in a request.
export function insertItems(db: Database, receiptId: string, items: ReceiptItem[], only?: { sql: string; values: unknown[] }): Statement {
  const rows = items.map((item) => ({ ...item, key: itemKey(item), suggested: item.suggested ? 1 : 0 }));
  return db
    .prepare(
      `INSERT INTO receipt_items (receipt_id, position, item_key, text, code, name, suggested, quantity_milli, unit, minor)
       SELECT ?, key, value ->> 'key', value ->> 'text', value ->> 'code', value ->> 'name', value ->> 'suggested', value ->> 'quantityMilli', value ->> 'unit', value ->> 'minor'
       FROM json_each(?)${only ? ` WHERE EXISTS (${only.sql})` : ''}`,
    )
    .bind(receiptId, JSON.stringify(rows), ...(only?.values ?? []));
}

interface NameRow {
  key: string;
  name: string;
  suggested: 0 | 1;
}

/** Remembers names. One that the owner confirmed is only replaced by another confirmed one. */
async function rememberNames(db: Database, merchantId: string, rows: NameRow[], now: string): Promise<void> {
  if (!rows.length) return;
  await db
    .prepare(
      `INSERT INTO item_names (merchant_id, item_key, name, suggested, updated_at)
       SELECT ?, value ->> 'key', value ->> 'name', value ->> 'suggested', ? FROM json_each(?) WHERE true
       ON CONFLICT(merchant_id, item_key) DO UPDATE SET name = excluded.name, suggested = excluded.suggested, updated_at = excluded.updated_at
       WHERE excluded.suggested <= item_names.suggested`,
    )
    .bind(merchantId, now, JSON.stringify(rows))
    .run();
}

/** Learns the names on a saved receipt, for its code and also for its shorthand. */
export async function learnNames(db: Database, merchantId: string | null, items: ReceiptItem[], now: string): Promise<void> {
  if (!merchantId) return;
  const rows = items.filter((item) => item.name && !item.suggested).flatMap((item) => [...new Set([itemKey(item), textKey(item.text)])].filter(Boolean).map((key): NameRow => ({ key, name: item.name, suggested: 0 })));
  await rememberNames(db, merchantId, rows, now);
}

/** Full names for a store's shorthand: those learned before, then suggestions. `complete` is false when suggestions weren't available. */
export async function nameItems(env: Env, merchant: string, items: Pick<ReceiptItem, 'code' | 'text'>[], now: string): Promise<{ names: (ItemName | null)[]; complete: boolean }> {
  const db = env.DB;
  const merchantId = merchant ? await findMerchant(db, merchant) : null;
  const known = new Map<string, NameRow>();
  if (merchantId) {
    const keys = items.flatMap((item) => [itemKey(item), textKey(item.text)]);
    const { results } = await db
      .prepare('SELECT item_key AS key, name, suggested FROM item_names WHERE merchant_id = ? AND item_key IN (SELECT value FROM json_each(?))')
      .bind(merchantId, JSON.stringify(keys))
      .all<NameRow>();
    for (const row of results) known.set(row.key, row);
  }
  const find = (item: Pick<ReceiptItem, 'code' | 'text'>) => known.get(itemKey(item)) ?? known.get(textKey(item.text));
  const unknown = [...new Map(items.filter((item) => !find(item)).map((item) => [itemKey(item), item])).values()];
  let complete = true;
  if (unknown.length) {
    const suggested = await suggestNames(env.AI, merchant, unknown.map((item) => item.text));
    complete = suggested.complete;
    const rows = suggested.names.flatMap((name, i): NameRow[] => (name ? [{ key: itemKey(unknown[i]!), name, suggested: 1 }] : []));
    for (const row of rows) known.set(row.key, row);
    if (merchantId) await rememberNames(db, merchantId, rows, now);
  }
  return {
    names: items.map((item) => {
      const row = find(item);
      return row ? { name: row.name, suggested: Boolean(row.suggested) } : null;
    }),
    complete,
  };
}

/** Every time the product on one line of a receipt was bought, newest first. The same confirmed name counts at any store. */
export async function listPurchases(db: Database, receiptId: string, position: number): Promise<Purchase[]> {
  const { results } = await db
    .prepare(
      `SELECT r.id AS receiptId, r.purchase_date AS purchaseDate, r.currency, COALESCE(m.name, '') AS merchant, i.quantity_milli AS quantityMilli, i.unit, i.minor
       FROM receipt_items own JOIN receipts o ON o.id = own.receipt_id
       CROSS JOIN receipt_items i JOIN receipts r ON r.id = i.receipt_id AND r.status = 'saved' AND r.deleted_at IS NULL
       LEFT JOIN merchants m ON m.id = r.merchant_id
       WHERE own.receipt_id = ? AND own.position = ? AND (
         (i.item_key = own.item_key AND r.merchant_id IS o.merchant_id)
         OR (own.name <> '' AND NOT own.suggested AND NOT i.suggested AND LOWER(i.name) = LOWER(own.name)))
       ORDER BY r.purchase_date DESC, r.n DESC, i.position LIMIT 100`,
    )
    .bind(receiptId, position)
    .all<Purchase>();
  return results;
}
