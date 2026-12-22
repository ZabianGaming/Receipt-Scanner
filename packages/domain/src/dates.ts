/** A calendar purchase date. Never a JS Date: no UTC shifting. */
export interface PurchaseDate {
  year: number;
  month: number;
  day: number;
}

/** Local wall-clock time printed on the receipt. */
export interface LocalTime {
  hour: number;
  minute: number;
}

function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function daysInMonth(y: number, m: number): number {
  return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1] ?? 0;
}

export function makePurchaseDate(year: number, month: number, day: number): PurchaseDate | null {
  if (![year, month, day].every(Number.isInteger)) return null;
  if (year < 1900 || year > 2999 || month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

export function purchaseDateToIso(d: PurchaseDate): string {
  const p = (n: number, w: number) => String(n).padStart(w, '0');
  return `${p(d.year, 4)}-${p(d.month, 2)}-${p(d.day, 2)}`;
}

export function parseIsoPurchaseDate(s: string): PurchaseDate | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? makePurchaseDate(Number(m[1]), Number(m[2]), Number(m[3])) : null;
}

/** Days since 1970-01-01 in the proleptic Gregorian calendar (H. Hinnant's days_from_civil). */
function dayNumber(d: PurchaseDate): number {
  const y = d.month <= 2 ? d.year - 1 : d.year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const mp = (d.month + 9) % 12;
  const doy = Math.floor((153 * mp + 2) / 5) + d.day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** Signed number of days from `a` to `b`. */
export function daysBetween(a: PurchaseDate, b: PurchaseDate): number {
  return dayNumber(b) - dayNumber(a);
}

export function comparePurchaseDates(a: PurchaseDate, b: PurchaseDate): -1 | 0 | 1 {
  const diff = dayNumber(a) - dayNumber(b);
  return diff < 0 ? -1 : diff > 0 ? 1 : 0;
}
