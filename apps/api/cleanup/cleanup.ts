/**
 * Cleans up receipts from the owner's computer: an assistant compares them with their pictures, looks products
 * up, and hands in its findings here. See docs/cleanup.md.
 */
import { randomUUID } from 'node:crypto';
import { expectedSum, sumItems } from '@receipts/receipt-parser';
import { insertItems, itemKey, ITEMS, listProducts, textKey } from '../src/items.ts';
import { getReceipt, updateReceipt } from '../src/receipts.ts';
import type { Database, Product, ReceiptFields, ReceiptItem, Statement } from '../src/types.ts';
import { InvalidInput, isId, readFields, readItems, record } from '../src/validate.ts';

type ProductRow = Omit<Product, 'printed'> & { updatedAt: string };
/** What a store's code or shorthand means. */
interface Rule {
  merchantId: string;
  key: string;
  name: string;
  suggested: 0 | 1;
  researched: 0 | 1;
  productId: string | null;
  updatedAt: string;
}
interface Change<T> {
  before: T | null;
  after: T | null;
}
interface ItemsState {
  items: ReceiptItem[];
  checkedAt: string | null;
}
interface ReceiptChange {
  id: string;
  /** Before the change. */
  revision: number;
  before: ItemsState;
  after: ItemsState;
}
interface Changes {
  products: Change<ProductRow>[];
  rules: Change<Rule>[];
  receipts: ReceiptChange[];
  fields?: { id: string; revision: number; before: ReceiptFields; after: ReceiptFields };
}

export interface WorkItem extends Omit<ReceiptItem, 'suggested'> {
  /** Who the name is from. Empty when there is none. */
  nameFrom: '' | 'owner' | 'research' | 'guess';
  product: string | null;
}
export interface WorkReceipt {
  id: string;
  revision: number;
  merchantId: string | null;
  merchant: string;
  date: string | null;
  totalMinor: number | null;
  subtotalMinor: number | null;
  taxMinor: number | null;
  /** The owner corrected these items, so they may only be changed after asking. */
  correctedByOwner: boolean;
  /** Not yet compared with the picture. */
  unchecked: boolean;
  itemsSum: number | null;
  expectedSum: number | null;
  items: WorkItem[];
  printedText: string;
  photos: { key: string; name: string }[];
}

interface Row {
  n: number;
  id: string;
  revision: number;
  merchantId: string | null;
  merchant: string;
  date: string | null;
  totalMinor: number | null;
  subtotalMinor: number | null;
  taxMinor: number | null;
  checkedAt: string | null;
  corrected: 0 | 1;
  text: string;
  items: string;
}

const parse = <T>(text: string): T => JSON.parse(text) as T;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const printedPart = ({ text, code, quantityMilli, unit, minor }: ReceiptItem) => ({ text, code, quantityMilli, unit, minor });
const productKey = (name: string) => name.toLowerCase();
const ruleKey = (merchantId: string, key: string) => `${merchantId} ${key}`;
const money = (minor: number) => (minor / 100).toFixed(2);

// The properties are always in this order, so that rows can be compared as text.
const toProduct = ({ id, name, brand, size, type, source, updatedAt }: ProductRow): ProductRow => ({ id, name, brand, size, type, source, updatedAt });
const toRule = ({ merchantId, key, name, suggested, researched, productId, updatedAt }: Rule): Rule => ({ merchantId, key, name, suggested, researched, productId, updatedAt });

async function readProducts(db: Database): Promise<Map<string, ProductRow>> {
  const { results } = await db.prepare('SELECT id, name, brand, size, type, source, updated_at AS updatedAt FROM products').all<ProductRow>();
  return new Map(results.map((product) => [product.id, toProduct(product)]));
}

async function readRules(db: Database): Promise<Map<string, Rule>> {
  const { results } = await db.prepare('SELECT merchant_id AS merchantId, item_key AS key, name, suggested, researched, product_id AS productId, updated_at AS updatedAt FROM item_names').all<Rule>();
  return new Map(results.map((rule) => [ruleKey(rule.merchantId, rule.key), toRule(rule)]));
}

const findRule = (rules: Map<string, Rule>, merchantId: string | null, item: Pick<ReceiptItem, 'code' | 'text'>): Rule | undefined =>
  merchantId ? (rules.get(ruleKey(merchantId, itemKey(item))) ?? rules.get(ruleKey(merchantId, textKey(item.text)))) : undefined;

async function readReceipts(db: Database): Promise<Row[]> {
  const { results } = await db
    .prepare(
      `SELECT r.n, r.id, r.revision, r.merchant_id AS merchantId, COALESCE(m.name, '') AS merchant, r.purchase_date AS date, r.total_minor AS totalMinor, r.subtotal_minor AS subtotalMinor,
         r.tax_minor AS taxMinor, r.items_checked_at AS checkedAt, COALESCE(json_extract(r.recognition, '$.itemsCorrected'), 0) AS corrected, r.ocr_text AS text, ${ITEMS}
       FROM receipts r LEFT JOIN merchants m ON m.id = r.merchant_id WHERE r.status = 'saved' AND r.deleted_at IS NULL ORDER BY r.n`,
    )
    .all<Row>();
  return results;
}

/** Receipts whose items the owner corrected, in the review or later. Only choosing names doesn't count. */
async function readCorrected(db: Database, rows: Row[]): Promise<Set<string>> {
  const { results } = await db
    .prepare(`SELECT receipt_id AS id, json_extract(changes, '$.items') AS items FROM receipt_history WHERE action = 'edited' AND json_extract(changes, '$.items') IS NOT NULL`)
    .all<{ id: string; items: string }>();
  const edited = results.filter(({ items }) => {
    const [before, after] = parse<[ReceiptItem[], ReceiptItem[]]>(items);
    // From nothing to something is what "Find items" does.
    return before.length > 0 && !same(before.map(printedPart), after.map(printedPart));
  });
  return new Set([...rows.filter((row) => row.corrected), ...edited].map(({ id }) => id));
}

/** Receipts that were never compared with their picture, or have an item that isn't known yet. */
export async function listWork(db: Database, { all = false, limit = 20 } = {}): Promise<{ receipts: WorkReceipt[]; left: number; products: Product[] }> {
  const [rows, rules, products] = await Promise.all([readReceipts(db), readRules(db), listProducts(db)]);
  const corrected = await readCorrected(db, rows);
  const isKnown = (row: Row, item: ReceiptItem) => {
    if ((item.minor ?? 0) < 0) return true;
    if (!row.merchantId) return Boolean(item.name && !item.suggested);
    const rule = findRule(rules, row.merchantId, item);
    return Boolean(rule && (rule.productId || rule.researched));
  };
  const waiting = rows
    .filter((row) => all || !row.checkedAt || !parse<ReceiptItem[]>(row.items).every((item) => isKnown(row, item)))
    // Items that stay unknown must not hold up new receipts.
    .sort((a, b) => Number(Boolean(a.checkedAt)) - Number(Boolean(b.checkedAt)) || b.n - a.n);
  const chosen = waiting.slice(0, limit);
  const { results: files } = await db
    .prepare(`SELECT receipt_id AS id, object_key AS key FROM receipt_files WHERE kind = 'archive' AND uploaded = 1 AND receipt_id IN (SELECT value FROM json_each(?)) ORDER BY receipt_id, page, part`)
    .bind(JSON.stringify(chosen.map((row) => row.id)))
    .all<{ id: string; key: string }>();
  const names = new Map(products.map((product) => [product.id, product.name]));
  return {
    left: waiting.length - chosen.length,
    products,
    receipts: chosen.map((row): WorkReceipt => {
      const items = parse<ReceiptItem[]>(row.items);
      const { id, revision, merchantId, merchant, date, totalMinor, subtotalMinor, taxMinor } = row;
      return {
        id, revision, merchantId, merchant, date, totalMinor, subtotalMinor, taxMinor,
        correctedByOwner: corrected.has(id),
        unchecked: !row.checkedAt,
        itemsSum: sumItems(items),
        expectedSum: expectedSum({ subtotal: subtotalMinor, total: totalMinor, tax: taxMinor }),
        items: items.map(({ suggested, ...item }) => {
          const rule = findRule(rules, merchantId, item);
          const nameFrom = !item.name ? '' : suggested ? 'guess' : rule?.researched && rule.name === item.name ? 'research' : 'owner';
          return { ...item, nameFrom, product: (rule?.productId && names.get(rule.productId)) || null };
        }),
        printedText: row.text,
        photos: files.filter((file) => file.id === id).map((file, i) => ({ key: file.key, name: `${id}-${i + 1}.jpg` })),
      };
    }),
  };
}

interface FoundProduct extends Pick<Product, 'name' | 'brand' | 'size' | 'type' | 'source'> {
  /** Only to rename or correct a known product. */
  id?: string;
}
interface Findings {
  receipts: { id: string; revision: number; items?: ReceiptItem[]; ownerAgreed: boolean }[];
  names: { merchantId: string; code: string; text: string; product: FoundProduct | null }[];
}

function readText(value: unknown, what: string, longest: number): string {
  if (value !== undefined && typeof value !== 'string') throw new InvalidInput(`${what} must be text.`);
  const text = (value ?? '').replace(/\s+/g, ' ').trim();
  if (text.length > longest) throw new InvalidInput(`${what} is too long.`);
  return text;
}
function readList(value: unknown, what: string): Record<string, unknown>[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new InvalidInput(`${what} must be a list.`);
  return value.map((entry) => record(entry, what));
}
function readId(value: unknown, what: string): string {
  if (!isId(value)) throw new InvalidInput(`${what} needs an ID from work.json.`);
  return value;
}
function readRevision(value: unknown): number {
  if (!Number.isSafeInteger(value)) throw new InvalidInput('A receipt needs its revision from work.json.');
  return value as number;
}

function readItem(item: Record<string, unknown>) {
  // Left out by mistake, the price would be lost.
  if (item.minor === undefined) throw new InvalidInput(`"${String(item.text)}" needs a price in "minor", or null when it can't be read.`);
  return { text: item.text, code: item.code ?? '', name: item.name ?? '', suggested: false, quantityMilli: item.quantityMilli ?? 1000, unit: item.unit ?? '', minor: item.minor };
}

function readName(entry: Record<string, unknown>): Findings['names'][number] {
  const text = readText(entry.text, 'Printed item', 200);
  const code = readText(entry.code, 'Item code', 40);
  if (!text && !code) throw new InvalidInput('A name needs the printed text or code of its item.');
  const merchantId = readId(entry.merchantId, 'A name');
  // Left out by mistake, it would count as "keep the shorthand".
  if (entry.product === undefined) throw new InvalidInput(`"${text || code}" needs a product, or null to keep the shorthand.`);
  if (entry.product === null) return { merchantId, text, code, product: null };
  const product = record(entry.product, 'Product');
  const name = readText(product.name, 'Product name', 120);
  if (!name) throw new InvalidInput(`"${text || code}" needs a product name.`);
  return {
    merchantId, text, code,
    product: {
      ...(product.id === undefined ? {} : { id: readId(product.id, 'A product') }),
      name, brand: readText(product.brand, 'Brand', 80), size: readText(product.size, 'Size', 60), type: readText(product.type, 'Type', 60), source: readText(product.source, 'Source', 500),
    },
  };
}

function readFindings(value: unknown): Findings {
  const input = record(value, 'Findings');
  const unknown = Object.keys(input).filter((name) => !['receipts', 'names'].includes(name));
  if (unknown.length) throw new InvalidInput(`Unknown part: ${unknown.join(', ')}.`);
  return {
    receipts: readList(input.receipts, 'Receipts').map((entry) => ({
      id: readId(entry.id, 'A receipt'),
      revision: readRevision(entry.revision),
      ownerAgreed: entry.ownerAgreed === true,
      ...(entry.items === undefined ? {} : { items: readItems(readList(entry.items, 'Items').map(readItem)) }),
    })),
    names: readList(input.names, 'Names').map(readName),
  };
}

function findChanges<T>(before: Map<string, T>, after: Map<string, T>): Change<T>[] {
  return [...after].filter(([key, value]) => !same(before.get(key), value)).map(([key, value]) => ({ before: before.get(key) ?? null, after: value }));
}

/** Works out which products and names change. */
async function planNames(db: Database, names: Findings['names'], rules: Map<string, Rule>, now: string): Promise<{ products: Change<ProductRow>[]; rules: Change<Rule>[] }> {
  const known = await readProducts(db);
  const products = new Map(known);
  const { results: merchants } = await db.prepare('SELECT id FROM merchants').all<{ id: string }>();
  const next = new Map(rules);

  function putProduct({ id, ...details }: FoundProduct): ProductRow {
    const named = [...products.values()].find((product) => productKey(product.name) === productKey(details.name));
    if (id && !products.has(id)) throw new InvalidInput(`"${details.name}" has an unknown product ID.`);
    if (id && named && named.id !== id) throw new InvalidInput(`Another product is already called "${details.name}". Use that one.`);
    const old = id ? products.get(id)! : named;
    // Details that were left out stay as they are.
    const given = Object.fromEntries(Object.entries(details).filter(([, detail]) => detail));
    const product = toProduct({ id: randomUUID(), brand: '', size: '', type: '', source: '', updatedAt: now, ...old, ...given, name: details.name });
    if (old && same(old, product)) return old;
    product.updatedAt = now;
    products.set(product.id, product);
    return product;
  }

  for (const { merchantId, code, text, product: found } of names) {
    if (!merchants.some((merchant) => merchant.id === merchantId)) throw new InvalidInput(`"${text || code}" is for an unknown store.`);
    const product = found && putProduct(found);
    const coded = code ? (rules.get(ruleKey(merchantId, itemKey({ code, text })))?.productId ?? null) : null;
    for (const key of new Set([itemKey({ code, text }), textKey(text)])) {
      if (!key) continue;
      const place = ruleKey(merchantId, key);
      const rule = next.get(place);
      // Items with different codes can share their shorthand. It keeps the meaning that it has.
      if (code && key === textKey(text) && rule && !rule.suggested && rule.productId !== coded) continue;
      const made: Rule = rule && !rule.suggested && !rule.researched
        ? { ...rule, productId: product?.id ?? rule.productId }
        : { merchantId, key, name: product?.name ?? text, suggested: 0, researched: 1, productId: product?.id ?? null, updatedAt: rule?.updatedAt ?? now };
      if (!same(rule, made)) next.set(place, { ...made, updatedAt: now });
    }
  }
  // A renamed product is renamed everywhere, except where the owner chose the name.
  for (const [place, rule] of next) {
    const name = rule.productId && products.get(rule.productId)?.name;
    if (name && rule.researched && rule.name !== name) next.set(place, { ...rule, name, updatedAt: now });
  }
  return { products: findChanges(known, products), rules: findChanges(rules, next) };
}

/** Saves all changes at once, or none when a receipt was changed meanwhile. */
async function write(db: Database, { products, rules, receipts }: Changes, action: string, now: string, last: Statement): Promise<void> {
  const added = <T>(changes: Change<T>[]) => changes.flatMap(({ after }) => (after ? [after] : []));
  const removed = <T>(changes: Change<T>[]) => JSON.stringify(changes.flatMap(({ before, after }) => (before && !after ? [before] : [])));
  const edited = receipts.filter(({ before, after }) => !same(before.items, after.items));
  const states = JSON.stringify(receipts.map((receipt) => ({ id: receipt.id, revision: receipt.revision, checkedAt: receipt.after.checkedAt, edited: edited.includes(receipt) ? 1 : 0 })));
  const names = JSON.stringify(added(products).map((product) => ({ ...product, key: productKey(product.name) })));
  await db.batch([
    // Invalid JSON is an error that plain SQL can raise, and it takes back the whole batch.
    db
      .prepare(`SELECT json(CASE WHEN EXISTS (SELECT 1 FROM json_each(?) e LEFT JOIN receipts r ON r.id = e.value ->> 'id' WHERE r.revision IS NOT e.value ->> 'revision') THEN 'changed' ELSE '0' END)`)
      .bind(states),
    // Names are unique, so exchanged ones first have to get out of each other's way.
    db.prepare(`UPDATE products SET key = id WHERE id IN (SELECT value ->> 'id' FROM json_each(?))`).bind(names),
    db
      .prepare(
        `INSERT INTO products (id, name, key, brand, size, type, source, updated_at)
         SELECT value ->> 'id', value ->> 'name', value ->> 'key', value ->> 'brand', value ->> 'size', value ->> 'type', value ->> 'source', value ->> 'updatedAt' FROM json_each(?) WHERE true
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, key = excluded.key, brand = excluded.brand, size = excluded.size, type = excluded.type, source = excluded.source, updated_at = excluded.updated_at`,
      )
      .bind(names),
    db.prepare(`DELETE FROM item_names WHERE EXISTS (SELECT 1 FROM json_each(?) e WHERE e.value ->> 'merchantId' = merchant_id AND e.value ->> 'key' = item_key)`).bind(removed(rules)),
    db
      .prepare(
        `INSERT INTO item_names (merchant_id, item_key, name, suggested, researched, product_id, updated_at)
         SELECT value ->> 'merchantId', value ->> 'key', value ->> 'name', value ->> 'suggested', value ->> 'researched', value ->> 'productId', value ->> 'updatedAt' FROM json_each(?) WHERE true
         ON CONFLICT(merchant_id, item_key) DO UPDATE SET name = excluded.name, suggested = excluded.suggested, researched = excluded.researched, product_id = excluded.product_id, updated_at = excluded.updated_at`,
      )
      .bind(JSON.stringify(added(rules))),
    db.prepare(`DELETE FROM products WHERE id IN (SELECT value ->> 'id' FROM json_each(?)) AND NOT EXISTS (SELECT 1 FROM item_names n WHERE n.product_id = products.id)`).bind(removed(products)),
    db.prepare('DELETE FROM receipt_items WHERE receipt_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(edited.map(({ id }) => id))),
    insertItems(db, edited.map(({ id, after }) => ({ id, items: after.items }))),
    db
      .prepare(
        `UPDATE receipts SET items_checked_at = e.value ->> 'checkedAt', revision = receipts.revision + (e.value ->> 'edited'),
           updated_at = CASE WHEN e.value ->> 'edited' THEN ? ELSE receipts.updated_at END
         FROM json_each(?) e WHERE receipts.id = e.value ->> 'id'`,
      )
      .bind(now, states),
    db
      .prepare(`INSERT INTO receipt_history (receipt_id, action, changes, at) SELECT value ->> 'id', ?, value -> 'changes', ? FROM json_each(?)`)
      .bind(action, now, JSON.stringify(edited.map(({ id, before, after }) => ({ id, changes: { items: [before.items, after.items] } })))),
    last,
  ]);
}

const remember = (db: Database, changes: Changes, now: string): Statement => db.prepare('INSERT INTO cleanups (at, changes) VALUES (?, ?)').bind(now, JSON.stringify(changes));

export interface Report {
  lines: string[];
  warnings: string[];
}

const itemsText = (items: ReceiptItem[]) =>
  items.map(({ name, text, quantityMilli, unit, minor }) => `${name || text}${quantityMilli === 1000 && !unit ? '' : ` × ${quantityMilli / 1000}${unit && ` ${unit}`}`} ${minor === null ? 'no price' : money(minor)}`).join('; ') || 'no items';

/** Saves what was found. With `check`, only says what would change. */
export async function applyFindings(db: Database, value: unknown, now: string, check = false): Promise<Report> {
  const findings = readFindings(value);
  const [rows, rules] = await Promise.all([readReceipts(db), readRules(db)]);
  const corrected = await readCorrected(db, rows);
  const planned = await planNames(db, findings.names, rules, now);
  const next = new Map(rules);
  for (const { after } of planned.rules) next.set(ruleKey(after!.merchantId, after!.key), after!);
  const warnings: string[] = [];

  const label = (row: Row) => `${row.merchant || 'Unknown store'} ${row.date ?? 'without date'}`;
  const checked = new Map(findings.receipts.map((receipt) => [receipt.id, receipt]));
  if (checked.size !== findings.receipts.length) throw new InvalidInput('A receipt is listed twice.');
  for (const { id, revision } of findings.receipts) {
    const row = rows.find((r) => r.id === id);
    if (!row) throw new InvalidInput(`Receipt ${id} doesn't exist or is in the trash.`);
    if (row.revision !== revision) throw new InvalidInput(`${label(row)} was changed after it was listed. List it again.`);
  }

  function correctItems(row: Row, before: ReceiptItem[], { items: found, ownerAgreed }: Findings['receipts'][number]): ReceiptItem[] {
    if (!found) return before;
    if (corrected.has(row.id) && !ownerAgreed && !same(found.map(printedPart), before.map(printedPart))) {
      throw new InvalidInput(`The owner corrected the items of ${label(row)}. Ask first, then set "ownerAgreed" to true.`);
    }
    const sum = sumItems(found);
    const expected = expectedSum({ subtotal: row.subtotalMinor, total: row.totalMinor, tax: row.taxMinor });
    if (sum !== null && expected !== null && sum !== expected) warnings.push(`${label(row)}: the items add up to ${money(sum)}, but ${money(expected)} is expected.`);
    return found.map((item) => {
      const old = before.find((other) => itemKey(other) === itemKey(item));
      if (old?.name && !old.suggested) return { ...item, name: old.name };
      // Names belong to a store. Only without one are they kept just on the receipt.
      if (!row.merchantId && item.name) return item;
      return { ...item, name: old?.name ?? '', suggested: Boolean(old?.name) };
    });
  }

  const receipts = rows.flatMap((row): ReceiptChange[] => {
    const found = checked.get(row.id);
    const before: ItemsState = { items: parse(row.items), checkedAt: row.checkedAt };
    const items = (found ? correctItems(row, before.items, found) : before.items).map((item) => {
      const rule = findRule(next, row.merchantId, item);
      if (!rule || rule.suggested) return item;
      // Another name was chosen by the owner for this receipt.
      const isOurs = !item.name || item.suggested || item.name === findRule(rules, row.merchantId, item)?.name;
      return isOurs ? { ...item, name: rule.name, suggested: false } : item;
    });
    const after: ItemsState = { items, checkedAt: found ? now : row.checkedAt };
    return same(before, after) ? [] : [{ id: row.id, revision: row.revision, before, after }];
  });

  const lines = [
    ...planned.products.map(({ before, after }) => (!before ? `New product: ${after!.name}` : before.name === after!.name ? `Product details changed: ${after!.name}` : `Product renamed: ${before.name} → ${after!.name}`)),
    ...planned.rules.map(({ after }) => `${rows.find((row) => row.merchantId === after!.merchantId)?.merchant ?? 'A store'}: ${after!.key} = ${after!.name}${after!.researched ? '' : ' (the owner’s name)'}`),
    ...receipts.map(({ id, before, after }) => `${label(rows.find((row) => row.id === id)!)}: ${same(before.items, after.items) ? 'checked, nothing to change' : `${itemsText(before.items)} → ${itemsText(after.items)}`}`),
  ];
  if (!lines.length) return { lines: ['Nothing to change.'], warnings };
  const changes: Changes = { ...planned, receipts };
  if (!check) await write(db, changes, 'cleaned up', now, remember(db, changes, now));
  return { lines, warnings };
}

/** Corrects a store, date or total. Only after the owner agreed. */
export async function correctReceipt(db: Database, value: unknown, now: string): Promise<Report> {
  const input = record(value, 'Correction');
  const id = readId(input.id, 'A correction');
  const revision = readRevision(input.revision);
  const wanted = record(input.fields, 'Fields');
  const current = await getReceipt(db, id);
  if (!current || current.deletedAt) throw new InvalidInput("This receipt doesn't exist or is in the trash.");
  const before = readFields({ ...current });
  const unknown = Object.keys(wanted).filter((name) => !(name in before));
  if (unknown.length) throw new InvalidInput(`Unknown field: ${unknown.join(', ')}.`);
  if (input.ownerAgreed !== true) throw new InvalidInput('Ask the owner first, then set "ownerAgreed" to true.');
  // A new total may turn a purchase into a return, or back.
  const isSettled = 'kind' in wanted || !('totalMinor' in wanted) || before.kind === 'both';
  const after = readFields({ ...before, ...(isSettled ? {} : { kind: undefined }), ...wanted });
  if (same(before, after)) return { lines: ['Nothing to change.'], warnings: [] };
  const result = await updateReceipt(db, id, revision, after, undefined, undefined, now);
  if (!result || 'conflict' in result) throw new InvalidInput('This receipt was changed after it was listed. List it again.');
  await remember(db, { products: [], rules: [], receipts: [], fields: { id, revision: result.receipt.revision, before, after } }, now).run();
  const names = (Object.keys(before) as (keyof ReceiptFields)[]).filter((name) => before[name] !== after[name]);
  return { lines: names.map((name) => `${name}: ${before[name] ?? 'none'} → ${after[name] ?? 'none'}`), warnings: [] };
}

/** Takes back the last cleanup, except for what was changed since. Repeating it goes further back. */
export async function undoLast(db: Database, now: string): Promise<Report> {
  const last = await db.prepare('SELECT id, at, changes FROM cleanups WHERE undone_at IS NULL ORDER BY id DESC LIMIT 1').first<{ id: number; at: string; changes: string }>();
  if (!last) return { lines: ['There is nothing to undo.'], warnings: [] };
  const { products, rules, receipts, fields } = parse<Changes>(last.changes);
  const undone = db.prepare('UPDATE cleanups SET undone_at = ? WHERE id = ?').bind(now, last.id);
  if (fields) {
    // Corrections from before returns were marked don't have every field.
    const result = await updateReceipt(db, fields.id, fields.revision, readFields({ ...fields.before }), undefined, undefined, now);
    await undone.run();
    if (!result || 'conflict' in result) return { lines: [], warnings: ['The corrected receipt was changed or removed since, so it was left as it is.'] };
    return { lines: [`Undid the correction from ${last.at}.`], warnings: [] };
  }
  const [{ results: rows }, currentRules, currentProducts] = await Promise.all([
    db
      .prepare(`SELECT r.id, r.revision, ${ITEMS} FROM receipts r WHERE r.id IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify(receipts.map((receipt) => receipt.id)))
      .all<{ id: string; revision: number; items: string }>(),
    readRules(db),
    readProducts(db),
  ]);
  const turn = <T>({ before, after }: Change<T>): Change<T> => ({ before: after, after: before });
  const back: Changes = {
    products: products.filter(({ after }) => same(currentProducts.get(after!.id), after)).map(turn),
    rules: rules.filter(({ after }) => same(currentRules.get(ruleKey(after!.merchantId, after!.key)), after)).map(turn),
    receipts: receipts.flatMap(({ id, before, after }) => {
      const row = rows.find((r) => r.id === id);
      // Other details may have changed since, but not the items.
      return row && same(parse(row.items), after.items) ? [{ id, revision: row.revision, before: after, after: before }] : [];
    }),
  };
  await write(db, back, 'cleanup undone', now, undone);
  const kept = products.length + rules.length + receipts.length - back.products.length - back.rules.length - back.receipts.length;
  return {
    lines: [`Undid the cleanup from ${last.at}: ${back.receipts.length} receipts, ${back.rules.length} names and ${back.products.length} products.`],
    warnings: kept ? [`${kept} of its changes were changed again since, so they were left as they are.`] : [],
  };
}
