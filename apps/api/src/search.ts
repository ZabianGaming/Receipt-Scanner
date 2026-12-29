import { parseIsoPurchaseDate, parseMoneyToMinor } from '@receipts/domain';
import { GAS } from './categories.ts';
import { merchantKey } from './merchants.ts';
import { SORTS, type Database, type ReceiptPage, type ReceiptSummary, type Sort, type Total } from './types.ts';
import { InvalidInput, isId, isKind } from './validate.ts';

const PAGE_SIZE = 40;
const MAX_WORDS = 8;

// The same rules as the receipt_amounts view.
const HAS_REST = `r.total_minor > r.fuel_minor AND COALESCE(r.category_id, '${GAS}') = '${GAS}'`;
export const SUMMARY = `r.id, r.revision, COALESCE(m.name, '') AS merchant, r.merchant_id AS merchantId,
  COALESCE(c.name, '') || CASE WHEN ${HAS_REST} AND rest.id IS NOT c.id THEN ' + ' || COALESCE(rest.name, 'No category') ELSE '' END AS category, r.purchase_date AS purchaseDate,
  r.currency, r.total_minor AS totalMinor, r.kind, r.created_at AS createdAt, r.deleted_at AS deletedAt,
  (SELECT f.id FROM receipt_files f WHERE f.receipt_id = r.id AND f.kind = 'thumbnail' ORDER BY f.page LIMIT 1) AS thumbnailId`;
export const FROM = `FROM receipts r LEFT JOIN merchants m ON m.id = r.merchant_id
  LEFT JOIN categories c ON c.id = COALESCE(r.category_id, CASE WHEN r.fuel_minor IS NOT NULL THEN '${GAS}' ELSE m.category_id END)
  LEFT JOIN categories rest ON rest.id = m.category_id`;

// Receipts without the sorted value always come last.
const PRINTED = `r.purchase_date || COALESCE(r.purchase_time, '')`;
const ORDER: Record<Sort, { key: string; direction: 'ASC' | 'DESC' }> = {
  newest: { key: `COALESCE(${PRINTED}, '')`, direction: 'DESC' },
  oldest: { key: `COALESCE(${PRINTED}, '9999')`, direction: 'ASC' },
  added: { key: 'r.created_at', direction: 'DESC' },
  highest: { key: 'COALESCE(r.total_minor, -9000000000000)', direction: 'DESC' },
  lowest: { key: 'COALESCE(r.total_minor, 9000000000000)', direction: 'ASC' },
  merchant: { key: `COALESCE(UPPER(m.name), '\u{10FFFF}')`, direction: 'ASC' },
};

type SortKey = string | number;

function encodeCursor(key: SortKey, id: string): string {
  const bytes = new TextEncoder().encode(JSON.stringify([key, id]));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function decodeCursor(cursor: string): [SortKey, string] {
  try {
    const bytes = Uint8Array.from(atob(cursor.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (Array.isArray(value) && value.length === 2 && ['string', 'number'].includes(typeof value[0]) && isId(value[1])) return value as [SortKey, string];
  } catch {
    // Reported below.
  }
  throw new InvalidInput('Invalid page.');
}

/** One searched word: it may match the receipt's text, its items, its merchant, or its total. */
function wordFilter(word: string): { sql: string; values: unknown[] } | null {
  const options: string[] = [];
  const values: unknown[] = [];
  if (/[\p{L}\p{N}]/u.test(word)) {
    options.push('r.n IN (SELECT rowid FROM receipt_search WHERE receipt_search MATCH ?)');
    values.push(`"${word.replaceAll('"', ' ')}"*`);
    // Full names aren't in the printed text.
    options.push("r.id IN (SELECT receipt_id FROM receipt_items WHERE instr(' ' || LOWER(name), ' ' || ?))");
    values.push(word.toLowerCase());
    const key = merchantKey(word);
    if (/[\p{L}\p{N}]/u.test(key)) {
      options.push('r.merchant_id IN (SELECT id FROM merchants WHERE instr(key, ?) UNION SELECT merchant_id FROM merchant_aliases WHERE instr(key, ?))');
      values.push(key, key);
    }
  }
  const total = parseMoneyToMinor(word);
  if (total) {
    options.push('ABS(r.total_minor) = ?');
    values.push(Math.abs(total.minor));
  }
  return options.length ? { sql: `(${options.join(' OR ')})`, values } : null;
}

/** The chosen category: an ID, null for receipts without one, or undefined for all. */
function chosenCategory(query: URLSearchParams): string | null | undefined {
  const category = query.get('category');
  if (category && category !== 'none' && !isId(category)) throw new InvalidInput('Unknown category.');
  return category ? (category === 'none' ? null : category) : undefined;
}

function filters(query: URLSearchParams): { where: string[]; values: unknown[] } {
  const where = [`r.status = 'saved'`, query.get('trash') === '1' ? 'r.deleted_at IS NOT NULL' : 'r.deleted_at IS NULL'];
  const values: unknown[] = [];
  const merchant = query.get('merchant');
  if (merchant) {
    where.push('r.merchant_id = ?');
    values.push(merchant);
  }
  const category = chosenCategory(query);
  if (category !== undefined) {
    where.push('r.n IN (SELECT n FROM receipt_amounts WHERE category_id IS ?)');
    values.push(category);
  }
  const kind = query.get('kind');
  if (kind) {
    if (!isKind(kind)) throw new InvalidInput('Unknown kind of receipt.');
    // An exchange is a purchase and a return.
    where.push(kind === 'both' ? "r.kind = 'both'" : "r.kind IN (?, 'both')");
    if (kind !== 'both') values.push(kind);
  }
  const ranges = [['from', '>='], ['to', '<='], ['min', '>='], ['max', '<=']] as const;
  for (const [name, operator] of ranges) {
    const value = query.get(name);
    if (!value) continue;
    const isDate = name === 'from' || name === 'to';
    if (isDate && !parseIsoPurchaseDate(value)) throw new InvalidInput('Dates must be real dates.');
    if (!isDate && !/^-?\d{1,10}$/.test(value)) throw new InvalidInput('Amounts must be whole cents.');
    where.push(`${isDate ? 'r.purchase_date' : 'r.total_minor'} ${operator} ?`);
    values.push(isDate ? value : Number(value));
  }
  for (const word of (query.get('q') ?? '').trim().split(/\s+/).slice(0, MAX_WORDS)) {
    const filter = wordFilter(word);
    if (!filter) continue;
    where.push(filter.sql);
    values.push(...filter.values);
  }
  return { where, values };
}

export async function listReceipts(db: Database, query: URLSearchParams): Promise<ReceiptPage> {
  const sort = (query.get('sort') ?? 'newest') as Sort;
  if (!SORTS.includes(sort)) throw new InvalidInput('Unknown sort order.');
  const { key, direction } = ORDER[sort];
  const { where, values } = filters(query);
  const cursor = query.get('cursor');
  let count: number | null = null;
  let totals: Total[] | null = null;
  if (cursor) {
    where.push(`(${key}, r.id) ${direction === 'ASC' ? '>' : '<'} (?, ?)`);
    values.push(...decodeCursor(cursor));
  } else {
    const category = chosenCategory(query);
    const amount = category === undefined ? 'r.total_minor' : '(SELECT SUM(a.minor) FROM receipt_amounts a WHERE a.n = r.n AND a.category_id IS ?)';
    const { results } = await db
      .prepare(`SELECT currency, COUNT(*) AS count, SUM(amount) AS minor FROM (SELECT r.currency, ${amount} AS amount ${FROM} WHERE ${where.join(' AND ')}) GROUP BY currency ORDER BY count DESC, currency`)
      .bind(...(category === undefined ? [] : [category]), ...values)
      .all<{ currency: string; count: number; minor: number | null }>();
    count = results.reduce((sum, row) => sum + row.count, 0);
    totals = results.flatMap(({ currency, minor }) => (minor === null ? [] : [{ currency, minor }]));
  }
  const { results } = await db
    .prepare(`SELECT ${SUMMARY}, ${key} AS sortKey ${FROM} WHERE ${where.join(' AND ')} ORDER BY ${key} ${direction}, r.id ${direction} LIMIT ${PAGE_SIZE + 1}`)
    .bind(...values)
    .all<ReceiptSummary & { sortKey: SortKey }>();
  const shown = results.slice(0, PAGE_SIZE);
  const last = shown.at(-1);
  return {
    receipts: shown.map(({ sortKey: _sortKey, ...receipt }) => receipt),
    next: results.length > PAGE_SIZE && last ? encodeCursor(last.sortKey, last.id) : null,
    count,
    totals,
  };
}

/** Saved receipts made from the same file, or with the same day and total. */
export async function findDuplicates(db: Database, query: URLSearchParams): Promise<{ sameFile: ReceiptSummary[]; similar: ReceiptSummary[] }> {
  const find = async (sql: string, ...values: unknown[]) => {
    const statement = db.prepare(`SELECT ${SUMMARY} ${FROM} WHERE r.status = 'saved' AND r.deleted_at IS NULL AND ${sql} ORDER BY r.n DESC LIMIT 3`);
    return (await statement.bind(...values).all<ReceiptSummary>()).results;
  };
  const sha = query.get('sha256');
  const date = query.get('date');
  const total = query.get('total');
  const [sameFile, similar] = await Promise.all([
    // Receipts split from one scan share a source, so that source is not a duplicate of itself.
    sha
      ? find('r.id IN (SELECT f.receipt_id FROM receipt_files f JOIN sources s ON s.id = f.source_id WHERE s.sha256 = ? AND s.id <> ?)', sha, query.get('source') ?? '')
      : [],
    date && total ? find('r.purchase_date = ? AND r.total_minor = ?', date, Number(total)) : [],
  ]);
  return { sameFile, similar };
}
