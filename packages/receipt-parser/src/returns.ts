import type { CurrencyCode } from '@receipts/domain';
import { findItems, settleItems, type PrintedItem } from './items.ts';
import type { ReceiptLine } from './lines.ts';
import { labelText, lastAmount } from './money-fields.ts';

/** What a receipt records. An exchange is both. */
export type ReceiptKind = 'purchase' | 'return' | 'both';

const RETURN_HEADING = /^\W*(?:RETURNS?|REFUNDS?)\W*$/;
const RETURN_TOTAL = /\b(?:(?:RETURN|REFUND) TOTAL|TOTAL (?:RETURN|REFUND))\b/;
const PURCHASE_TOTAL = /\b(?:(?:PURCHASE|SALE) TOTAL|TOTAL PURCHASE)\b/;
const EXCHANGE_TOTAL = /\b(?:EXCHANGE TOTAL|TOTAL EXCHANGE)\b/;
const SUBTOTAL = /\bSUB ?-?TOTAL\b/;
const TAX = /\bTAX\b/;

export interface Exchange {
  /** Purchases minus returns. */
  total: number;
  /** The printed net total is what the two parts add up to. */
  isConfirmed: boolean;
  /** Only when they add up to the total. */
  subtotal: number | null;
  tax: number | null;
  items: PrintedItem[];
}

/** Whether a line gives the total of a return. */
export const isReturnTotal = (line: ReceiptLine): boolean => RETURN_TOTAL.test(labelText(line.normalized));
export const hasReturnHeading = (lines: ReceiptLine[]): boolean => lines.some((line) => RETURN_HEADING.test(line.normalized));

/** The amount of tax, without the amount it was charged on: "8.000 on $5.00 $0.40". */
export const withoutTaxBase = (line: ReceiptLine): ReceiptLine =>
  TAX.test(line.normalized) ? { ...line, normalized: line.normalized.replace(/\bON [$-]*[\dOS,]+[.,][\dOS]{2}(?![\d%])-?/, 'ON') } : line;

/** The tax on a line that gives one. Its point is sometimes read as a colon: "$2:23-". Only for amounts that are then checked against the total. */
export const taxOn = (line: ReceiptLine, currency: CurrencyCode): number | null =>
  lastAmount(withoutTaxBase(line).normalized.replace(/(\d):(\d{2})(?!\d|:)/g, '$1.$2'), currency)?.minor ?? null;

/** A receipt with a returned part and a bought part, each with its own subtotal, tax and total. Null for any other receipt. */
export function findExchange(lines: ReceiptLine[], currency: CurrencyCode): Exchange | null {
  const last = (label: RegExp) => {
    const line = lines.findLast((l) => label.test(labelText(l.normalized)) && lastAmount(l.normalized, currency));
    return line && { index: lines.indexOf(line), minor: lastAmount(line.normalized, currency)!.minor };
  };
  const returned = last(RETURN_TOTAL);
  const bought = last(PURCHASE_TOTAL);
  const net = last(EXCHANGE_TOTAL);
  if (!returned || !(bought || net)) return null;

  const sum = bought ? Math.abs(bought.minor) - Math.abs(returned.minor) : null;
  // A minus sign is easily lost, so the sign comes from the parts when they agree on the amount.
  const total = sum !== null && (!net || Math.abs(net.minor) === Math.abs(sum)) ? sum : net!.minor;

  // Each part ends at its own total.
  const ends = [{ index: returned.index, sign: -1, whole: returned.minor }, { index: bought?.index ?? lines.length, sign: 1, whole: bought?.minor ?? null }].sort((a, b) => a.index - b.index);
  let from = 0;
  const parts = ends.map(({ index, sign, whole }) => {
    const own = lines.slice(from, index);
    from = index + 1;
    const line = own.findLast((l) => SUBTOTAL.test(labelText(l.normalized)) && lastAmount(l.normalized, currency));
    const subtotal = line ? sign * Math.abs(lastAmount(line.normalized, currency)!.minor) : null;
    const taxes = own.filter((l) => TAX.test(labelText(l.normalized)) && !SUBTOTAL.test(labelText(l.normalized))).flatMap((l) => Math.abs(taxOn(l, currency) ?? NaN) || []);
    const all = taxes.reduce((sum, tax) => sum + tax, 0);
    // Several rates have a line each, but some stores add a line with their sum.
    const isSplit = subtotal !== null && whole !== null && Math.abs(subtotal) + all === Math.abs(whole);
    const tax = taxes.length ? sign * (isSplit ? all : taxes.at(-1)!) : null;
    return { subtotal, tax, items: settleItems(findItems(own), subtotal) };
  });
  const add = (name: 'subtotal' | 'tax') => parts.reduce((all, part) => all + (part[name] ?? 0), 0);
  const subtotal = add('subtotal');
  const tax = add('tax');
  const isWhole = parts.every((part) => part.subtotal !== null) && Math.abs(subtotal + tax - total) <= 1;
  return {
    total,
    isConfirmed: sum !== null && net !== undefined && Math.abs(net.minor) === Math.abs(sum),
    subtotal: isWhole ? subtotal : null,
    tax: isWhole ? tax : null,
    items: parts.flatMap((part) => part.items),
  };
}
