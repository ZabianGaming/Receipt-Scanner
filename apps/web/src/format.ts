import type { ReceiptKind } from '@receipts/api/types';
import { formatMoney } from '@receipts/domain';

const day = (iso: string) => new Date(`${iso}T00:00:00`);

export const longDate = (iso: string): string => day(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
export const shortDate = (iso: string): string => day(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
export const fullDate = (iso: string): string => day(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
export const monthName = (iso: string): string => day(iso).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
export const clock = (time: string): string => new Date(`2000-01-01T${time}`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

export const amountText = (minor: number | null, currency: string): string => (minor === null ? 'No total' : formatMoney({ minor, currency }));

/** Today's date here, not in UTC. */
export function today(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Reads a typed amount such as "12", "12.5" or "1,234.56". Null when empty, undefined when it isn't an amount. */
export function readAmount(text: string): number | null | undefined {
  const value = text.replace(/[$\s]/g, '');
  if (!value) return null;
  const match = /^(\d{1,3}(?:,\d{3})+|\d{1,8})?(?:[.,](\d{1,2}))?$/.exec(value);
  if (!match || (!match[1] && !match[2])) return undefined;
  return Number((match[1] ?? '0').replaceAll(',', '')) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

export const amountInput = (minor: number | null): string => (minor === null ? '' : (Math.abs(minor) / 100).toFixed(2));

/** Thousandths as pumps print them: 2699 is "2.699". */
export const milliText = (milli: number): string => (milli / 1000).toFixed(3);

/** Reads a typed number with up to three decimals as thousandths. Null when empty, undefined when it isn't one. */
export function readMilli(text: string): number | null | undefined {
  const value = text.replace(/[$\s]/g, '');
  if (!value) return null;
  const match = /^(\d{0,4})(?:[.,](\d{1,3}))?$/.exec(value);
  if (!match || (!match[1] && !match[2])) return undefined;
  return Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0'));
}

/** The tags of a receipt. */
export const KIND_NAMES: Record<ReceiptKind, string> = { purchase: 'Purchase', return: 'Return', both: 'Purchase + Return' };

export const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`;

const SMALL = new Set(['and', 'of', 'the', 'at', 'in', 'on', '&']);

/** A store number without a "#", such as "RACEWAY 0947". Shorter numbers can belong to the name: "Pier 1". */
const BARE_NUMBER = /\s+(?:(?:store|str|no)\.?\s+)?(0\d{1,4}|\d{3,4})$/i;

/** The store number printed after a name, or nothing. */
export function printedStoreNumber(printed: string): string {
  return /#\s*(\d{1,6})(?!\d)/.exec(printed)?.[1] ?? BARE_NUMBER.exec(printed.trim())?.[1] ?? '';
}

/** Shows a printed name such as "JOE'S DELI #12" the way it would be written: "Joe's Deli". */
export function readableName(printed: string): string {
  const name = printed
    .replace(/\s*#\s*\d+.*$/, '')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.!)]+$/gu, '')
    .replace(BARE_NUMBER, '')
    // A speck or fold before the name is often read as one small letter.
    .replace(/^\p{Ll}\s+(?=\p{Lu})/u, '')
    .replace(/\s+/g, ' ');
  return titleCase(name);
}

/** Writes "MAIN ST" as "Main St". Text that already has small letters is kept. */
export function titleCase(name: string): string {
  if (/\p{Ll}/u.test(name)) return name;
  return name.split(' ').map((word, i) => {
    const lower = word.toLowerCase();
    return i && SMALL.has(lower) ? lower : lower.replace(/^\p{L}|(?<=[-.])\p{L}/gu, (letter) => letter.toUpperCase());
  }).join(' ');
}

/** The sign in front of an amount, such as "$". */
export const currencySign = (currency: string): string =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency }).formatToParts(0).find((part) => part.type === 'currency')?.value ?? '';
