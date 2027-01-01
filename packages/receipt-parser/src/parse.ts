import type { CurrencyCode, Money, NormalizedOcrDocument, PurchaseDate } from '@receipts/domain';
import { findAddress, isAddressLine, type Address } from './address.ts';
import { findDateCandidates, isLongAgo, type DateValue } from './dates.ts';
import { findFuel, mentionsFuel, type Fuel } from './fuel.ts';
import { expectedSum, findItems, settleItems, type PrintedItem } from './items.ts';
import { assembleLines, hasMoneyToken, normalizeLineText, type Candidate, type ReceiptLine } from './lines.ts';
import { findLabeledAmountCandidates, findTotalCandidates, labelText, lastAmount, repeatedCharge } from './money-fields.ts';
import { findExchange, hasReturnHeading, isReturnTotal, taxOn, withoutTaxBase, type ReceiptKind } from './returns.ts';
import { DEFAULT_FIELD_RULES, type FieldRules } from './rules.ts';

export const PARSER_VERSION = '0.13.0';

export type FieldConfidence = 'high' | 'medium' | 'low' | 'none';

export interface ParsedField<T> {
  value: T | null;
  confidence: FieldConfidence;
  candidates: Candidate<T>[];
  warnings: string[];
}

export interface ParseResult {
  parserVersion: string;
  merchantText: ParsedField<string>;
  date: ParsedField<DateValue>;
  total: ParsedField<Money>;
  subtotal: ParsedField<Money>;
  tax: ParsedField<Money>;
  storeNumber: ParsedField<string>;
  address: Address | null;
  /** Null unless gallons and price multiply to an amount on the receipt. */
  fuel: Fuel | null;
  /** The words say fuel was bought, whether or not its numbers could be read. */
  mentionsFuel: boolean;
  /** What was bought. Empty when it is only fuel. */
  items: PrintedItem[];
  kind: ReceiptKind;
  warnings: string[];
}

export interface ParseOptions {
  rules?: FieldRules;
  currency?: CurrencyCode;
  scanDate?: PurchaseDate;
}

/** Candidates must be sorted best first. A best score <= 0 is too weak to use as a value. */
function toField<T>(name: string, candidates: Candidate<T>[]): ParsedField<T> {
  const [best, second] = candidates;
  if (!best || best.score <= 0) {
    return {
      value: null,
      confidence: 'none',
      candidates,
      warnings: [best ? `${name}: no reliable candidate` : `${name} not found`],
    };
  }
  const lead = best.score - (second?.score ?? 0);
  const confidence: FieldConfidence = best.score >= 3 && lead >= 1 ? 'high' : best.score >= 2 ? 'medium' : 'low';
  return { value: best.value, confidence, candidates, warnings: [] };
}

const FOREIGN_MARKERS: [RegExp, CurrencyCode][] = [
  [/(?<![A-Z])(CAD|C\$)(?![A-Z])/, 'CAD'],
  [/€|(?<![A-Z])EUR(?![A-Z])/, 'EUR'],
  [/£|(?<![A-Z])GBP(?![A-Z])/, 'GBP'],
];

/**
 * An explicit currency marker on a line that carries an amount wins over the default;
 * amounts are never converted.
 */
function detectCurrency(lines: ReceiptLine[], fallback: CurrencyCode): CurrencyCode {
  const found = new Set<CurrencyCode>();
  for (const line of lines) {
    if (!hasMoneyToken(line.normalized)) continue;
    for (const [re, code] of FOREIGN_MARKERS) if (re.test(line.normalized)) found.add(code);
  }
  return found.size === 1 ? [...found][0]! : fallback;
}

const PHONE = /\(?\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}/;
const STREET = /^\d+\s+\S/;
const URL = /^(HTTPS?:|WWW\.)/;

/** "Thank you for shopping Ingles #474" names the store when its logo at the top can't be read. */
const THANKS = /\bTHANK(?:S| ?YOU)? FOR (?:SHOPPING|VISITING|CHOOSING)(?: AT| WITH)? ([A-Z][A-Z'&. -]*?)(?: ?#? ?\d+)?[.!]*$/;
/** The first letter of a greeting is often cut off or misread. */
const GREETING = /^\W*\w{0,2}ELCOME\b(?: T[O0]\b)?\W*/i;
/** Numbers of the receipt itself, and the heading of its returns. */
const NOT_THE_STORE = /\b(?:RCPT|RECEIPT)\b|\bREC ?#|^\W*(?:RETURNS?|REFUNDS?|PURCHASES?)\W*$/;
/** Below this, the letters are guesses, such as a logo or background read as text. */
const LEGIBLE = 0.4;
const NOT_A_NAME = /^(?:US|OUR|YOUR|YOU|HERE|TODAY|WITH|THE|LOCAL)\b/;

function thankedMerchant(lines: ReceiptLine[]): Candidate<string>[] {
  for (const line of lines) {
    const name = THANKS.exec(line.normalized)?.[1]?.trim();
    if (!name || NOT_A_NAME.test(name) || name.length < 3 || name.split(' ').length > 4) continue;
    return [{ value: name, lineIndex: line.index, score: 2.5, reasons: ['named in the thank-you line'] }];
  }
  return [];
}

function merchantCandidates(lines: ReceiptLine[], rules: FieldRules): Candidate<string>[] {
  const header = lines.filter((l) => l.region === 'header');
  const out: Candidate<string>[] = [];
  for (const line of header) {
    const text = line.text.trim().replace(GREETING, '');
    const n = normalizeLineText(text);
    if ((line.confidence ?? 1) < LEGIBLE || isAddressLine(text) || NOT_THE_STORE.test(n)) continue;
    if ((n.match(/[A-Z]/g) ?? []).length < 3) continue;
    if (PHONE.test(n) || STREET.test(n) || URL.test(n)) continue;
    if (findDateCandidates([line], rules.date).length > 0) continue;
    out.push({
      value: text.replace(/\s+/g, ' '),
      lineIndex: line.index,
      score: out.length === 0 ? 2 : 1,
      reasons: [out.length === 0 ? 'first header text line' : 'header text line'],
    });
  }
  return [...thankedMerchant(lines), ...out];
}

/** A tax line that doesn't say so, such as "GEORGIA 9% 4.50", between the subtotal and the total. Trusted only when it leads to an amount that was paid. */
function unnamedTax(lines: ReceiptLine[], subtotal: ParsedField<Money>, total: ParsedField<Money>, currency: CurrencyCode): Candidate<Money> | null {
  const from = subtotal.candidates[0]?.lineIndex;
  if (!subtotal.value || from === undefined) return null;
  const isPaid = (minor: number) => total.candidates.some((c) => c.value.minor === minor);
  for (const line of lines.slice(from + 1, from + 6)) {
    const value = /\d ?%/.test(line.normalized) ? lastAmount(line.normalized, currency) : null;
    if (value?.minor && isPaid(subtotal.value.minor + value.minor)) return { value, lineIndex: line.index, score: 2, reasons: ['adds up to the total'] };
  }
  return null;
}

/** All tax lines between the subtotal and the total, for a receipt with several rates. Trusted only when they lead to an amount that was paid. */
function summedTax(lines: ReceiptLine[], subtotal: ParsedField<Money>, tax: ParsedField<Money>, total: ParsedField<Money>, currency: CurrencyCode): Candidate<Money> | null {
  const from = subtotal.candidates[0]?.lineIndex;
  if (!subtotal.value || from === undefined) return null;
  const before = Math.abs(subtotal.value.minor);
  const isPaid = (minor: number) => total.candidates.some((c) => Math.abs(c.value.minor) === before + minor);
  if (tax.value && isPaid(Math.abs(tax.value.minor))) return null;
  let sum = 0;
  let lineIndex = -1;
  for (const line of lines.slice(from + 1, from + 8)) {
    const label = labelText(line.normalized);
    if (/\bTOTAL\b/.test(label) && !/\bTAX\b/.test(label)) break;
    const minor = /\bTAX\b|\d ?%/.test(label) ? taxOn(line, currency) : null;
    if (minor === null) continue;
    sum += Math.abs(minor);
    lineIndex = line.index;
  }
  return sum && isPaid(sum) ? { value: { minor: subtotal.value.minor < 0 ? -sum : sum, currency }, lineIndex, score: 2, reasons: ['adds up to the total'] } : null;
}

/** Whether an amount is another one with its first digits cut off, or with one digit misread. */
function isMisreadOf(minor: number, other: number): boolean {
  const [a, b] = [String(minor), String(other)];
  return b.endsWith(a.padStart(3, '0')) || (a.length === b.length && [...a].filter((digit, i) => digit !== b[i]).length === 1);
}

/** The subtotal plus tax, for a total that can't be read or seems misread. When it isn't printed anywhere else either, it is marked to check. */
function summedTotal(lines: ReceiptLine[], total: ParsedField<Money>, subtotal: ParsedField<Money>, tax: ParsedField<Money>, currency: CurrencyCode): Pick<ParsedField<Money>, 'value' | 'confidence'> | null {
  if (!subtotal.value || !tax.value) return null;
  const minor = subtotal.value.minor + tax.value.minor;
  if (minor <= 0 || total.value?.minor === minor) return null;
  const used = [subtotal, tax].map((field) => field.candidates[0]?.lineIndex);
  const isPrinted = lines.some((line) => !used.includes(line.index) && lastAmount(line.normalized, currency)?.minor === minor);
  if (total.value && !(isPrinted && isMisreadOf(total.value.minor, minor))) return null;
  return { value: { minor, currency }, confidence: isPrinted ? 'medium' : 'low' };
}

function storeNumberCandidates(lines: ReceiptLine[], labels: string[]): Candidate<string>[] {
  const out: Candidate<string>[] = [];
  for (const line of lines) {
    for (const label of labels) {
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = new RegExp(`(?<![A-Z])${escaped}\\s*#?\\s*:?\\s*(\\d{1,6})(?!\\d)`).exec(line.normalized);
      if (m) {
        out.push({ value: m[1]!, lineIndex: line.index, score: 2, reasons: [`label "${label}"`] });
        break;
      }
    }
  }
  return out;
}

const MUCH_MORE = 1.5;

/** How much less sure a second reading may be and still count. */
const DATE_LEAD = 0.3;

/** Many receipts print the date twice. When the two differ in one digit, one of them was misread. */
function misreadDate([best, ...others]: Candidate<DateValue>[], lines: ReceiptLine[]): boolean {
  if (!best) return false;
  const digits = ({ value: { date } }: Candidate<DateValue>) => `${date.year}${String(date.month).padStart(2, '0')}${String(date.day).padStart(2, '0')}`;
  const sure = (c: Candidate<DateValue>) => lines[c.lineIndex]?.confidence ?? 1;
  const own = digits(best);
  return others.some((other) => other.score > 0 && other.lineIndex !== best.lineIndex && sure(other) >= sure(best) - DATE_LEAD
    && [...digits(other)].filter((digit, i) => digit !== own[i]).length === 1);
}

/** Where a date is printed says little about it. One that was read well and has no rival needs no second look. */
function isClearDate([best, ...others]: Candidate<DateValue>[], lines: ReceiptLine[]): boolean {
  if (!best || best.score < 1 || (lines[best.lineIndex]?.confidence ?? 1) < LEGIBLE) return false;
  const { year, month, day } = best.value.date;
  return others.every(({ score, value: { date } }) => score <= 0 || (date.year === year && date.month === month && date.day === day));
}

/** Generic receipt interpretation of an OCR document. Never invents values. */
export function parseReceipt(doc: NormalizedOcrDocument, opts: ParseOptions = {}): ParseResult {
  const rules = opts.rules ?? DEFAULT_FIELD_RULES;
  const lines = assembleLines(doc);
  const defaultCurrency = opts.currency ?? 'USD';
  const currency = detectCurrency(lines, defaultCurrency);
  const warnings: string[] = [];
  if (lines.length === 0) warnings.push('no text recognized');
  if (currency !== defaultCurrency) warnings.push('currency differs from default');

  const total = toField('total', findTotalCandidates(lines, rules.total, currency));
  const subtotal = toField(
    'subtotal',
    findLabeledAmountCandidates(lines, { ...rules.total, positiveLabels: rules.subtotalLabels, excludeLabels: [] }, currency),
  );
  let tax = toField(
    'tax',
    findLabeledAmountCandidates(
      lines.map(withoutTaxBase),
      {
        ...rules.total,
        positiveLabels: rules.taxLabels,
        excludeLabels: [
          'TAX EXEMPT', 'BEFORE TAX', 'PRE TAX', 'TAX INCLUDED',
          'TOTAL INCL TAX', 'TOTAL INC TAX', 'TOTAL INCLUDING TAX', 'TOTAL AFTER TAX',
        ],
      },
      currency,
    ),
  );
  const date = toField('date', findDateCandidates(lines, rules.date, opts.scanDate));
  if (date.confidence === 'low' && isClearDate(date.candidates, lines)) date.confidence = 'medium';
  if (misreadDate(date.candidates, lines) || (date.value && opts.scanDate && isLongAgo(date.value.date, opts.scanDate))) date.confidence = 'low';
  const merchantText = toField('merchant', merchantCandidates(lines, rules));
  const storeNumber = toField('store number', storeNumberCandidates(lines, rules.storeNumberLabels));

  for (const f of [merchantText, date, total]) warnings.push(...f.warnings);

  if (!tax.value) {
    const found = unnamedTax(lines, subtotal, total, currency);
    if (found) tax = toField('tax', [found]);
  }
  const allTaxes = summedTax(lines, subtotal, tax, total, currency);
  if (allTaxes) tax = toField('tax', [allTaxes]);
  const exchange = findExchange(lines, currency);
  if (exchange) {
    total.value = { minor: exchange.total, currency };
    total.confidence = exchange.isConfirmed ? 'high' : 'medium';
    subtotal.value = exchange.subtotal === null ? null : { minor: exchange.subtotal, currency };
    tax.value = exchange.tax === null ? null : { minor: exchange.tax, currency };
  }
  // The minus signs of a return are easily lost.
  const totalLine = lines[total.candidates[0]?.lineIndex ?? -1];
  if (!exchange && total.value && totalLine && isReturnTotal(totalLine) && total.value.minor > 0) total.value = { ...total.value, minor: -total.value.minor };
  if (!exchange && total.value && total.value.minor < 0 && subtotal.value && tax.value && Math.abs(Math.abs(subtotal.value.minor) + Math.abs(tax.value.minor) + total.value.minor) <= 1) {
    for (const field of [subtotal, tax]) field.value = { ...field.value!, minor: -Math.abs(field.value!.minor) };
  }
  // A fold or pen mark in front of an amount is read as a minus sign.
  if (!exchange && total.value && total.value.minor > 0) {
    for (const field of [subtotal, tax]) if (field.value && field.value.minor < 0) field.value = { ...field.value, minor: -field.value.minor };
  }
  if (!exchange && !total.value) Object.assign(total, summedTotal(lines, total, subtotal, tax, currency));
  if (!exchange && total.value && subtotal.value && tax.value) {
    const sum = subtotal.value.minor + tax.value.minor;
    // Another amount, such as the card charge, that the subtotal and tax confirm is better than a misread total.
    const confirmed = total.candidates.find((c) => c.value.minor === sum);
    if (confirmed) {
      total.value = confirmed.value;
      if (total.confidence === 'low') total.confidence = 'medium';
    }
    else Object.assign(total, summedTotal(lines, total, subtotal, tax, currency));
    if (Math.abs(sum - total.value.minor) > 1) warnings.push('total does not equal subtotal + tax');
  } else if (!exchange && total.value) {
    // Without a subtotal to compare with, the card charge can still show that one digit was misread.
    const charge = repeatedCharge(lines, rules.total, currency);
    if (charge && charge.minor !== total.value.minor && isMisreadOf(total.value.minor, charge.minor)) Object.assign(total, { value: charge, confidence: 'medium' });
  }

  const fuel = findFuel(lines);
  const expected = expectedSum({ subtotal: subtotal.value?.minor ?? null, total: total.value?.minor ?? null, tax: tax.value?.minor ?? null });
  const items = fuel && fuel.minor === total.value?.minor ? [] : (exchange?.items ?? settleItems(findItems(lines), expected));
  // Prices that add up to much more than the total mean that another amount, such as the tax, was taken for it.
  if (!exchange && !fuel && !subtotal.value && total.value && total.value.minor > 0 && items.length > 2
    && items.reduce((sum, item) => sum + (item.minor ?? 0), 0) > MUCH_MORE * total.value.minor) total.confidence = 'low';
  const isReturn = total.value ? total.value.minor < 0 : hasReturnHeading(lines);

  return {
    parserVersion: PARSER_VERSION,
    merchantText,
    date,
    total,
    subtotal,
    tax,
    storeNumber,
    address: findAddress(lines),
    fuel,
    mentionsFuel: mentionsFuel(lines),
    items,
    kind: exchange ? 'both' : isReturn ? 'return' : 'purchase',
    warnings,
  };
}
