import { parseIsoPurchaseDate, parseMoneyToMinor } from '@receipts/domain';
import { merchantKey } from './merchants.ts';
import { SORTS, type Database, type ReceiptPage, type ReceiptSummary, type Sort } from './types.ts';
import { InvalidInput, isId } from './validate.ts';

const PAGE_SIZE = 40;
const MAX_WORDS = 8;

export const SUMMARY = `r.id, r.revision, COALESCE(m.name, '') AS merchant, r.merchant_id AS merchantId, r.purchase_date AS purchaseDate,
  r.currency, r.total_minor AS totalMinor, r.created_at AS createdAt, r.deleted_at AS deletedAt,
  (SELECT f.id FROM receipt_files f WHERE f.receipt_id = r.id AND f.kind = 'thumbnail' ORDER BY f.page LIMIT 1) AS thumbnailId`;
export const FROM = 'FROM receipts r LEFT JOIN merchants m ON m.id = r.merchant_id';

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

/** One searched word: it may match the receipt's text, its merchant, or its total. */
function wordFilter(word: string): { sql: string; values: unknown[] } | null {
  const options: string[] = [];
  const values: unknown[] = [];
  if (/[\p{L}\p{N}]/u.test(word)) {
    options.push('r.n IN (SELECT rowid FROM receipt_search WHERE receipt_search MATCH ?)');
    values.push(`"${word.replaceAll('"', ' ')}"*`);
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

function filters(query: URLSearchParams): { where: string[]; values: unknown[] } {
  const where = [`r.status = 'saved'`, query.get('trash') === '1' ? 'r.deleted_at IS NOT NULL' : 'r.deleted_at IS NULL'];
  const values: unknown[] = [];
  const merchant = query.get('merchant');
  if (merchant) {
    where.push('r.merchant_id = ?');
    values.push(merchant);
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
  if (cursor) {
    where.push(`(${key}, r.id) ${direction === 'ASC' ? '>' : '<'} (?, ?)`);
    values.push(...decodeCursor(cursor));
  } else {
    const row = await db.prepare(`SELECT COUNT(*) AS count ${FROM} WHERE ${where.join(' AND ')}`).bind(...values).first<{ count: number }>();
    count = row?.count ?? 0;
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
