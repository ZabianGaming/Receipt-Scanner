import type { SpendingRow } from '@receipts/api/types';

export interface StoreSpending {
  name: string;
  storeNumber: string;
  address: string;
  count: number;
  minor: number;
  gallonsMilli: number;
  fuelMinor: number;
}

/** What was spent in one currency. Amounts in different currencies are never added together. */
export interface CurrencySpending {
  currency: string;
  minor: number;
  /** Largest first. */
  categories: { id: string | null; count: number; minor: number }[];
  /** In order. Months without receipts are left out. */
  months: { month: string; minor: number }[];
}

function group<K, T>(rows: SpendingRow[], key: (row: SpendingRow) => K, start: (row: SpendingRow) => T, add: (sum: T, row: SpendingRow) => void): T[] {
  const groups = new Map<K, T>();
  for (const row of rows) {
    const id = key(row);
    let sum = groups.get(id);
    if (!sum) groups.set(id, (sum = start(row)));
    add(sum, row);
  }
  return [...groups.values()];
}

const addAmount = (sum: { minor: number }, row: SpendingRow) => void (sum.minor += row.minor);
const byAmount = (a: { minor: number }, b: { minor: number }) => b.minor - a.minor;

export function byCurrency(rows: SpendingRow[]): CurrencySpending[] {
  const currencies = group(rows, (r) => r.currency, (r) => ({ currency: r.currency, count: 0 }), (sum, r) => void (sum.count += r.count));
  return currencies.sort((a, b) => b.count - a.count).map(({ currency }) => {
    const own = rows.filter((r) => r.currency === currency);
    return {
      currency,
      minor: own.reduce((sum, r) => sum + r.minor, 0),
      categories: group(own, (r) => r.categoryId, (r) => ({ id: r.categoryId, count: 0, minor: 0 }), (sum, r) => { addAmount(sum, r); sum.count += r.count; }).sort(byAmount),
      months: group(own, (r) => r.month, (r) => ({ month: r.month, minor: 0 }), addAmount).sort((a, b) => a.month.localeCompare(b.month)),
    };
  });
}

/** One entry per location, because one chain can have several. */
export function byStore(rows: SpendingRow[]): StoreSpending[] {
  const place = (r: SpendingRow) => JSON.stringify([r.merchantId, r.storeNumber || r.address]);
  return group(rows, place, (r): StoreSpending => ({ name: r.merchant, storeNumber: r.storeNumber, address: '', count: 0, minor: 0, gallonsMilli: 0, fuelMinor: 0 }), (sum, r) => {
    addAmount(sum, r);
    sum.address ||= r.address;
    sum.count += r.count;
    sum.gallonsMilli += r.gallonsMilli;
    sum.fuelMinor += r.fuelMinor;
  }).sort(byAmount);
}

/** Average price per gallon in thousandths of a dollar, or null without gallons. */
export const averagePrice = ({ gallonsMilli, fuelMinor }: { gallonsMilli: number; fuelMinor: number }): number | null =>
  gallonsMilli ? Math.round((fuelMinor * 10_000) / gallonsMilli) : null;
