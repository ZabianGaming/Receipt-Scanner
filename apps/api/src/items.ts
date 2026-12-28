import { findMerchant } from './merchants.ts';
import { suggestNames } from './names.ts';
import type { Database, Env, ItemName, Product, Purchase, ReceiptItem, Statement } from './types.ts';

export const textKey = (text: string) => text.normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
/** Which lines of a store are the same product: by its code, or else its shorthand. */
export const itemKey = ({ code, text }: Pick<ReceiptItem, 'code' | 'text'>): string => (code ? `#${code}` : textKey(text));

/** The items of `r` as JSON, so that many receipts need only one query. */
export const ITEMS = `(SELECT json_group_array(json_object('text', i.text, 'code', i.code, 'name', i.name, 'suggested', json(CASE WHEN i.suggested THEN 'true' ELSE 'false' END),
    'quantityMilli', i.quantity_milli, 'unit', i.unit, 'minor', i.minor))
  FROM (SELECT * FROM receipt_items WHERE receipt_id = r.id ORDER BY position) i) AS items`;

// One statement for all, because a free Worker may only run 50 in a request.
export function insertItems(db: Database, receipts: { id: string; items: ReceiptItem[] }[], only?: { sql: string; values: unknown[] }): Statement {
  const rows = receipts.flatMap(({ id, items }) => items.map((item, position) => ({ ...item, id, position, key: itemKey(item), suggested: item.suggested ? 1 : 0 })));
  return db
    .prepare(
      `INSERT INTO receipt_items (receipt_id, position, item_key, text, code, name, suggested, quantity_milli, unit, minor)
       SELECT value ->> 'id', value ->> 'position', value ->> 'key', value ->> 'text', value ->> 'code', value ->> 'name', value ->> 'suggested', value ->> 'quantityMilli', value ->> 'unit', value ->> 'minor'
       FROM json_each(?)${only ? ` WHERE EXISTS (${only.sql})` : ''}`,
    )
    .bind(JSON.stringify(rows), ...(only?.values ?? []));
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
       ON CONFLICT(merchant_id, item_key) DO UPDATE SET name = excluded.name, suggested = excluded.suggested, updated_at = excluded.updated_at, researched = 0,
         product_id = CASE WHEN excluded.name = item_names.name THEN item_names.product_id END
       WHERE excluded.suggested <= item_names.suggested`,
    )
    .bind(merchantId, now, JSON.stringify(rows))
    .run();
}

type Printed = Pick<ReceiptItem, 'code' | 'text'>;

/** The names learned for a store, looked up by code, or else by shorthand. */
async function knownNames(db: Database, merchantId: string | null, items: Printed[]): Promise<(item: Printed) => NameRow | undefined> {
  const known = new Map<string, NameRow>();
  if (merchantId && items.length) {
    const { results } = await db
      .prepare('SELECT item_key AS key, name, suggested FROM item_names WHERE merchant_id = ? AND item_key IN (SELECT value FROM json_each(?))')
      .bind(merchantId, JSON.stringify(items.flatMap((item) => [itemKey(item), textKey(item.text)])))
      .all<NameRow>();
    for (const row of results) known.set(row.key, row);
  }
  return (item) => known.get(itemKey(item)) ?? known.get(textKey(item.text));
}

/** Learns the names that the owner gave on a saved receipt, for the code and also for the shorthand. */
export async function learnNames(db: Database, merchantId: string | null, items: ReceiptItem[], now: string): Promise<void> {
  const named = items.filter((item) => item.name && !item.suggested);
  if (!merchantId || !named.length) return;
  const find = await knownNames(db, merchantId, named);
  // A name that was filled in from here is nothing new, and didn't come from the owner.
  const isNew = (item: ReceiptItem) => {
    const known = find(item);
    return known?.name !== item.name || Boolean(known.suggested);
  };
  await rememberNames(db, merchantId, named.filter(isNew).flatMap((item) => [...new Set([itemKey(item), textKey(item.text)])].filter(Boolean).map((key): NameRow => ({ key, name: item.name, suggested: 0 }))), now);
}

/** Fills in known names, for a receipt that was reviewed without a connection. */
export async function fillNames(db: Database, merchantId: string | null, items: ReceiptItem[]): Promise<ReceiptItem[]> {
  const unnamed = items.filter((item) => !item.name || item.suggested);
  const find = await knownNames(db, merchantId, unnamed);
  return items.map((item) => {
    const known = unnamed.includes(item) ? find(item) : undefined;
    return known && !known.suggested ? { ...item, name: known.name, suggested: false } : item;
  });
}

/** Full names for a store's shorthand that were learned before. `suggest` adds suggestions, and `complete` is false when those weren't available. */
export async function nameItems(env: Env, merchant: string, items: Printed[], suggest: boolean, now: string): Promise<{ names: (ItemName | null)[]; complete: boolean }> {
  const db = env.DB;
  const merchantId = merchant ? await findMerchant(db, merchant) : null;
  const find = await knownNames(db, merchantId, items);
  const guessed = new Map<string, NameRow>();
  const unknown = suggest ? [...new Map(items.filter((item) => !find(item)).map((item) => [itemKey(item), item])).values()] : [];
  let complete = true;
  if (unknown.length) {
    const suggested = await suggestNames(env.AI, merchant, unknown.map((item) => item.text));
    complete = suggested.complete;
    const rows = suggested.names.flatMap((name, i): NameRow[] => (name ? [{ key: itemKey(unknown[i]!), name, suggested: 1 }] : []));
    for (const row of rows) guessed.set(row.key, row);
    if (merchantId) await rememberNames(db, merchantId, rows, now);
  }
  return {
    names: items.map((item) => {
      const row = find(item) ?? guessed.get(itemKey(item));
      return row && (suggest || !row.suggested) ? { name: row.name, suggested: Boolean(row.suggested) } : null;
    }),
    complete,
  };
}

/** Every time the product on one line of a receipt was bought, newest first. The same product or confirmed name counts at any store. */
export async function listPurchases(db: Database, receiptId: string, position: number): Promise<Purchase[]> {
  const { results } = await db
    .prepare(
      `SELECT r.id AS receiptId, r.purchase_date AS purchaseDate, r.currency, COALESCE(m.name, '') AS merchant, i.quantity_milli AS quantityMilli, i.unit, i.minor
       FROM receipt_items own JOIN receipts o ON o.id = own.receipt_id
       CROSS JOIN receipt_items i JOIN receipts r ON r.id = i.receipt_id AND r.status = 'saved' AND r.deleted_at IS NULL
       LEFT JOIN merchants m ON m.id = r.merchant_id
       LEFT JOIN item_names mine ON mine.merchant_id = o.merchant_id AND mine.item_key = own.item_key
       LEFT JOIN item_names theirs ON theirs.merchant_id = r.merchant_id AND theirs.item_key = i.item_key
       WHERE own.receipt_id = ? AND own.position = ? AND (
         (i.item_key = own.item_key AND r.merchant_id IS o.merchant_id)
         OR mine.product_id = theirs.product_id
         OR (own.name <> '' AND NOT own.suggested AND NOT i.suggested AND LOWER(i.name) = LOWER(own.name)))
       ORDER BY r.purchase_date DESC, r.n DESC, i.position LIMIT 100`,
    )
    .bind(receiptId, position)
    .all<Purchase>();
  return results;
}

/** Every known product, with how each store prints it. */
export async function listProducts(db: Database): Promise<Product[]> {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.name, p.brand, p.size, p.type, p.source,
         (SELECT json_group_array(json_object('merchant', m.name, 'item', n.item_key)) FROM item_names n JOIN merchants m ON m.id = n.merchant_id WHERE n.product_id = p.id) AS printed
       FROM products p ORDER BY p.key`,
    )
    .all<Omit<Product, 'printed'> & { printed: string }>();
  return results.map((row) => ({ ...row, printed: JSON.parse(row.printed) as Product['printed'] }));
}
