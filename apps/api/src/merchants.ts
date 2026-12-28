import { compactMerchantText, SEED_MERCHANTS } from '@receipts/merchant-profiles';
import { textToOcrDocument } from '@receipts/ocr-core';
import { assembleLines, placeKeys } from '@receipts/receipt-parser';
import type { Database, MerchantSummary, Statement } from './types.ts';

/** Spelling-independent form, so "THE HOME DEPOT #0117" and "Home Depot" are one merchant. */
export const merchantKey = (name: string): string => compactMerchantText(name) || name.trim().toUpperCase();

const usualCategory = (name: string) =>
  SEED_MERCHANTS.find((m) => [m.canonicalName, ...m.aliases].some((known) => merchantKey(known) === merchantKey(name)))?.category ?? null;

export async function findMerchant(db: Database, name: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT id FROM merchants WHERE key = ?1 UNION ALL SELECT merchant_id FROM merchant_aliases WHERE key = ?1 LIMIT 1')
    .bind(merchantKey(name))
    .first<{ id: string }>();
  return row?.id ?? null;
}

/** The merchant with this name or alias, created if it is new. */
export async function resolveMerchant(db: Database, name: string): Promise<string | null> {
  if (!name) return null;
  const known = await findMerchant(db, name);
  if (known) return known;
  await db
    .prepare('INSERT INTO merchants (id, name, key, category_id) VALUES (?, ?, ?, (SELECT id FROM categories WHERE id = ?)) ON CONFLICT(key) DO NOTHING')
    .bind(crypto.randomUUID(), name, merchantKey(name), usualCategory(name))
    .run();
  return findMerchant(db, name);
}

const aliasStatement = (db: Database, merchantId: string, alias: string): Statement =>
  db.prepare('INSERT INTO merchant_aliases (key, alias, merchant_id) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING').bind(merchantKey(alias), alias, merchantId);

/** Remembers a printed name, unless it already means some merchant. */
export async function addAlias(db: Database, merchantId: string, alias: string): Promise<void> {
  if (!(await findMerchant(db, alias))) await aliasStatement(db, merchantId, alias).run();
}

const PLACES_AT_ONCE = 100;

/** Looks up the locations of receipts that don't have them yet. */
async function findPlaces(db: Database): Promise<void> {
  const { results } = await db.prepare(`SELECT n, ocr_text AS text FROM receipts WHERE places IS NULL AND status = 'saved' LIMIT ${PLACES_AT_ONCE}`).all<{ n: number; text: string }>();
  if (!results.length) return;
  await db.batch(results.map(({ n, text }) => db.prepare('UPDATE receipts SET places = ? WHERE n = ?').bind(JSON.stringify(placeKeys(assembleLines(textToOcrDocument(text)))), n)));
}

export async function listMerchants(db: Database): Promise<MerchantSummary[]> {
  await findPlaces(db);
  const [merchants, aliases, places] = await Promise.all([
    db
      .prepare(
        `SELECT m.id, m.name, m.category_id AS categoryId, COUNT(r.n) AS count, MAX(r.purchase_date) AS lastDate FROM merchants m
         LEFT JOIN receipts r ON r.merchant_id = m.id AND r.status = 'saved' AND r.deleted_at IS NULL
         GROUP BY m.id ORDER BY m.name COLLATE NOCASE, m.id`,
      )
      .all<Omit<MerchantSummary, 'aliases' | 'places'>>(),
    db.prepare('SELECT merchant_id AS id, alias FROM merchant_aliases ORDER BY alias').all<{ id: string; alias: string }>(),
    // A place where the owner used several stores, such as a mall, says nothing.
    db
      .prepare(
        `SELECT MIN(r.merchant_id) AS id, p.value AS place FROM receipts r, json_each(r.places) p
         WHERE r.status = 'saved' AND r.deleted_at IS NULL AND r.merchant_id IS NOT NULL
         GROUP BY p.value HAVING COUNT(DISTINCT r.merchant_id) = 1 ORDER BY p.value`,
      )
      .all<{ id: string; place: string }>(),
  ]);
  return merchants.results.map((m) => ({ ...m, aliases: aliases.results.filter((a) => a.id === m.id).map((a) => a.alias), places: places.results.filter((p) => p.id === m.id).map((p) => p.place) }));
}

export type MerchantChange = 'done' | 'missing' | 'taken';

const findName = (db: Database, id: string) => db.prepare('SELECT name FROM merchants WHERE id = ?').bind(id).first<{ name: string }>();

export async function renameMerchant(db: Database, id: string, name: string): Promise<MerchantChange> {
  const current = await findName(db, id);
  if (!current) return 'missing';
  const owner = await findMerchant(db, name);
  if (owner && owner !== id) return 'taken';
  await db.batch([
    db.prepare('DELETE FROM merchant_aliases WHERE key = ?').bind(merchantKey(name)),
    db.prepare('UPDATE merchants SET name = ?, key = ? WHERE id = ?').bind(name, merchantKey(name), id),
    // Receipts printed with the old name should still be recognized.
    ...(merchantKey(current.name) === merchantKey(name) ? [] : [aliasStatement(db, id, current.name)]),
  ]);
  return 'done';
}

/** Moves every receipt and alias to `into`, and keeps the old name as an alias. */
export async function mergeMerchant(db: Database, id: string, into: string, now: string): Promise<MerchantChange> {
  const [from, target] = await Promise.all([findName(db, id), findName(db, into)]);
  if (!from || !target || id === into) return 'missing';
  await db.batch([
    db
      .prepare(`INSERT INTO receipt_history (receipt_id, action, changes, at) SELECT id, 'merchant merged', ?, ? FROM receipts WHERE merchant_id = ?`)
      .bind(JSON.stringify({ merchant: [from.name, target.name] }), now, id),
    db.prepare('UPDATE receipts SET merchant_id = ?, revision = revision + 1, updated_at = ? WHERE merchant_id = ?').bind(into, now, id),
    db.prepare('UPDATE merchants SET category_id = COALESCE(category_id, (SELECT category_id FROM merchants WHERE id = ?)) WHERE id = ?').bind(id, into),
    db.prepare('UPDATE merchant_aliases SET merchant_id = ? WHERE merchant_id = ?').bind(into, id),
    // A name confirmed for either store is kept.
    db.prepare('INSERT INTO item_names (merchant_id, item_key, name, suggested, updated_at, product_id, researched) SELECT ?, item_key, name, suggested, updated_at, product_id, researched FROM item_names WHERE merchant_id = ? ON CONFLICT(merchant_id, item_key) DO UPDATE SET name = excluded.name, suggested = excluded.suggested, product_id = excluded.product_id, researched = excluded.researched WHERE (excluded.suggested, excluded.researched) < (item_names.suggested, item_names.researched)').bind(into, id),
    db.prepare('DELETE FROM item_names WHERE merchant_id = ?').bind(id),
    db.prepare('DELETE FROM merchants WHERE id = ?').bind(id),
    aliasStatement(db, into, from.name),
  ]);
  return 'done';
}

export async function removeAlias(db: Database, id: string, alias: string): Promise<void> {
  await db.prepare('DELETE FROM merchant_aliases WHERE merchant_id = ? AND alias = ?').bind(id, alias).run();
}
