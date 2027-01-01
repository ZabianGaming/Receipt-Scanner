import { parseMoneyToMinor } from '@receipts/domain';
import type { ReceiptLine } from './lines.ts';
import { labelText } from './money-fields.ts';

/** One thing that was bought, or a discount, as printed. */
export interface PrintedItem {
  /** The store's shorthand, without its code and price. */
  text: string;
  /** The store's own number or barcode, or nothing. */
  code: string;
  /** How many, in thousandths, because weights have decimals. */
  quantityMilli: number;
  /** Such as "lb" for a weight. Empty when things are counted. */
  unit: string;
  /** What the line adds to the receipt. Negative for discounts and returns, null when it can't be read. */
  minor: number | null;
  /** The lines it was read from. */
  lineIndexes: number[];
}

const MOST_ITEMS = 200;

/** What comes after the items. */
const END = /\b(?:SUB ?-?TOTAL|TOTAL|TAX|BALANCE|AMOUNT|AMT|TENDER(?:ED)?|TEND|CASH|CHANGE|VISA|MASTERCARD|AMEX|DISCOVER|DEBIT|CREDIT|GIFT CARD|EBT)\b/;
/** Lines that tell about the prices, but aren't part of the sum unless they are negative. */
const TELLS = /\b(?:SAVINGS?|SAVED?|YOU PAY|REG(?:ULAR)?\.? PRICE|WAS|PRICE YOU PAY|POINTS?|REWARDS?|MEMBER|CUSTOMER|ITEMS? SOLD|NUMBER OF)\b/;
const SKIPPED = /\d{1,2}([/-])\d{1,2}\1\d{2,4}|\d{3}[-. )]+\d{3}[-. ]\d{4}|\b\d{1,2}:\d{2}\b/;

/** An amount at the end, followed by at most a few letters that tell how it is taxed. The end of "No. 09" is not one. */
const PRICE = /(?<![\dOS.,/]|[A-Z](?=[OS]))(?![ $(-]*[OS]+[.,] )(\(?-?\$? ?[\dOS]{1,4}(?:,\d{3})*[.,] ?[\dOS]{2}-?\)?)(-?)\s*(?:[A-Z*]{1,3}|[A-Z] [A-Z])?\W*$/;
/** The same with its last digit missing. It is still known to be an item. */
const CUT_PRICE = /(?<![\dOS.,/])\$?\d{1,3}[.,] ?\d?\s+[A-Z]\W*$/;
/** "2 @ 3.49", "1.25 LB @ 0.69/LB", "3 @ 2/5.00", "2 X 1.19". The first group is what comes before it. */
const QUANTITY = /^(.*?)(?<![\d.,])(\d{1,3}(?:[.,]\d{1,3})?) ?(LBS?|KG|OZ|EA|CT|PK)?\.? ?(?:@|\bX\b|\bAT\b) ?(?:(\d{1,2}) ?(?:\/|FOR) ?)?\$?(\d{0,4}[.,]\d{2,3})(?! ?%)(?: ?(?:\/|PER) ?(?:LBS?|KG|EA|OZ))?/;
const HAS_WORD = /[A-Z]{2}|[A-Z]\d|\d[A-Z]/;

function readMinor(text: string): number | null {
  return parseMoneyToMinor(text.replace(/([.,]) /, '$1').replace(/\$ /, '$'))?.minor ?? null;
}

/** Digits that were read as similar letters: "T45002" is 745002. */
const DIGITS: Record<string, string> = { T: '7', O: '0', Q: '0', S: '5', I: '1', L: '1', B: '8', Z: '2', G: '6' };
function readCode(token: string): string | null {
  if (!/^[\dTOQSILBZG]{4,14}$/.test(token)) return null;
  if ((token.match(/\d/g) ?? []).length < Math.max(3, 0.75 * token.length)) return null;
  return token.replace(/\D/g, (letter) => DIGITS[letter]!);
}

/** Splits "A 745002 30GALTRASHBAG" into its code and shorthand. */
function describe(printed: string, taxed?: RegExp): { text: string; code: string } {
  let words = printed.replace(/ ?<[A-Z]>$/, '').replace(/^[^A-Z\d]+|[^A-Z\d%)."']+$/gi, '').split(' ').filter(Boolean);
  // A single letter in front tells how it is taxed.
  const flagged = () => words.length > 1 && /^[A-Z]$/i.test(words[0]!);
  if (flagged()) words = words.slice(1);
  let code = '';
  const first = readCode(words[0]?.toUpperCase() ?? '');
  if (first && words.length > 1) {
    code = first;
    words = words.slice(1);
    if (flagged()) words = words.slice(1);
  } else {
    // Some stores print the barcode after the name, with a letter behind it.
    const at = words.findIndex((word, i) => i > 0 && /^\d{8,14}$/.test(readCode(word.toUpperCase()) ?? ''));
    if (at > 0 && words.length - at <= 2) {
      code = readCode(words[at]!.toUpperCase())!;
      words = words.slice(0, at);
    }
  }
  if (code && taxed && words.length > 1 && taxed.test(words.at(-1)!)) words = words.slice(0, -1);
  return { text: words.join(' '), code };
}

/** Some stores print how an item is taxed in a column before the price, and explain it with "T = GA TAX". */
const TAX_LEGEND = /^\W*([A-Z]) ?= ?.*\bTAX\b/;

/** A barcode on a line of its own. */
const CODE_LINE = /^\W*\d{8,14}\W*$/;
/** "1 MUG", where the number may be how many. In "12 CT EGGS" it isn't. */
const COUNTED = /^([1-9]\d?) (?!(?:CT|PK|PACK|LBS?|OZ|ML|L|LTR|LITERS?|DZ|DOZEN|GAL|IN|INCH|FT|WAY|PC|PCS|PLY)\b)(?=[A-Z])/i;

function readQuantity(match: RegExpExecArray): { quantityMilli: number; unit: string; each: number } {
  const number = (text: string) => Number(text.replace(',', '.'));
  const word = match[3] ?? '';
  return {
    quantityMilli: Math.round(number(match[2]!) * 1000),
    unit: /^LB/.test(word) ? 'lb' : /^(?:KG|OZ)$/.test(word) ? word.toLowerCase() : '',
    each: (number(match[5]!) * 100) / Number(match[4] ?? 1),
  };
}

/** The tax letter B, which is often read as a similar digit. Only used where other lines do end with a B. */
const ENDS_WITH_B = /\d[.,]\d{2} B$/;
const LIKE_B = /(\d[.,]\d{2} ?)([83]B?)$/;

/** Lists what was bought, from the lines between the store's details and the totals. */
export function findItems(lines: ReceiptLine[]): PrintedItem[] {
  const items: PrintedItem[] = [];
  const taxLetters = lines.flatMap((line) => TAX_LEGEND.exec(line.normalized)?.[1] ?? []).join('');
  const taxed = taxLetters ? new RegExp(`^[TNF${taxLetters}]{1,2}$`) : undefined;
  /** The line before, when it had a name but no price. */
  let name: { text: string; index: number } | null = null;
  /** A quantity printed above its item. */
  let ahead: { quantityMilli: number; unit: string; each: number; index: number } | null = null;
  const isAbout = (each: number, quantityMilli: number, minor: number | null) => minor !== null && Math.abs(Math.abs(minor) - (each * quantityMilli) / 1000) <= 2;

  const add = (printed: string, minor: number | null, indexes: number[], quantity: { quantityMilli: number; unit: string } = { quantityMilli: 1000, unit: '' }, codeBelow = '') => {
    let { text, code } = describe(printed, taxed);
    code ||= codeBelow;
    if (!HAS_WORD.test(text.toUpperCase())) {
      // Coupons may only name the code of their item.
      if (minor !== null && minor < 0) [text, code] = ['Discount', ''];
      else if (!code) return;
    }
    if (ahead && quantity.quantityMilli === 1000 && isAbout(ahead.each, ahead.quantityMilli, minor)) {
      quantity = ahead;
      indexes = [ahead.index, ...indexes];
    }
    ahead = null;
    items.push({ text: text || code, code, quantityMilli: quantity.quantityMilli, unit: quantity.unit, minor, lineIndexes: indexes });
  };

  const hasB = lines.some((line) => ENDS_WITH_B.test(line.normalized));
  const read = (line: ReceiptLine) => (hasB ? line.normalized.replace(LIKE_B, (_, amount: string, letter: string) => amount + 'B'.repeat(letter.length)) : line.normalized);
  /** Whether a line is an item of its own with this price, so that a quantity above it is its own. */
  const isPriced = (line: ReceiptLine | undefined, each: number, quantityMilli: number) => {
    const price = line && PRICE.exec(read(line));
    return Boolean(price && HAS_WORD.test(read(line).slice(0, price.index)) && isAbout(each, quantityMilli, readMinor(price[1]! + price[2]!)));
  };

  for (const [at, line] of lines.entries()) {
    if (items.length >= MOST_ITEMS) break;
    const { index } = line;
    const normalized = read(line);
    const price = PRICE.exec(normalized);
    if (END.test(labelText(normalized)) && (price || /\b(?:SUB ?-?TOTAL|VISA|MASTERCARD)\b/.test(normalized))) {
      // "TAX" or "CREDIT" can also be printed above the items.
      if (items.length) break;
      name = null;
      continue;
    }
    if (SKIPPED.test(normalized)) {
      name = null;
      continue;
    }
    const minor = price && readMinor(price[1]! + price[2]!);
    const quantity = QUANTITY.exec(normalized);
    // The printed spelling is kept, because small letters are easier to read. Normalizing can change the length.
    const printed = (length: number) => (normalized.length === line.text.trim().length ? line.text.trim() : normalized).slice(0, length);
    if (quantity) {
      const counted = readQuantity(quantity);
      const before = printed(quantity[1]!.length).trim();
      const own = HAS_WORD.test(before.toUpperCase());
      // Without another amount behind it, the last one is the price of each.
      const amount = price && price.index >= quantity[0].length - 1 ? minor : null;
      const last = items.at(-1);
      if (own) add(before, amount ?? Math.round((counted.each * counted.quantityMilli) / 1000), [index], counted);
      else if (last && last.lineIndexes.at(-1) === index - 1 && !name && last.quantityMilli === 1000 && isAbout(counted.each, counted.quantityMilli, amount ?? last.minor) && (amount === null || amount === last.minor)) {
        Object.assign(last, { quantityMilli: counted.quantityMilli, unit: counted.unit });
        last.lineIndexes.push(index);
      } else if (name && !(amount === null && isPriced(lines[at + 1], counted.each, counted.quantityMilli))) add(name.text, amount ?? Math.round((counted.each * counted.quantityMilli) / 1000), [name.index, index], counted);
      else ahead = { ...counted, index };
      name = null;
      continue;
    }
    if (price && minor !== null) {
      const before = printed(price.index).trim();
      const isNamed = HAS_WORD.test(before.toUpperCase());
      if (TELLS.test(normalized) && minor >= 0) {
        name = null;
        continue;
      }
      if (isNamed || readCode(before) || (minor < 0 && !name)) add(before, minor, [index]);
      // The line below a name may hold its quantity, code and price of each.
      else if (name) add(name.text, minor, [name.index, index], undefined, /(?<![\d.,])\d{6,14}(?![\d.,])/.exec(before)?.[0]);
      name = null;
      continue;
    }
    const cut = CUT_PRICE.exec(normalized);
    if (cut && (line.region !== 'header' || (index > 0 && /\d[.,]\d /.test(cut[0]))) && HAS_WORD.test(normalized.slice(0, cut.index))) {
      add(printed(cut.index).trim(), null, [index]);
      name = null;
      continue;
    }
    name = /[A-Z]{3}/.test(normalized) && !TELLS.test(normalized) ? { text: line.text.trim(), index } : null;
  }
  // Some stores print the barcode below the item. Where one is above the first item, they belong to what follows.
  const codeAt = new Map(lines.flatMap((line) => (CODE_LINE.test(line.normalized) ? [[line.index, line.normalized.replace(/\D/g, '')]] : [])));
  if (!codeAt.has((items[0]?.lineIndexes[0] ?? 0) - 1)) {
    for (const item of items) {
      const below = item.lineIndexes.at(-1)! + 1;
      if (item.code || !codeAt.has(below)) continue;
      item.code = codeAt.get(below)!;
      item.lineIndexes.push(below);
    }
  }
  // A single name may start with a number, such as "7 UP". When all of them do, it is a column.
  const bought = items.filter((item) => item.minor === null || item.minor >= 0);
  if (lines.some((line) => /\bQTY\b.*\b(?:ITEM|DESC\w*|PRICE|AMOUNT|AMT|TOTAL)\b/.test(line.normalized)) || (bought.length > 1 && bought.every((item) => COUNTED.test(item.text)))) {
    for (const item of items) {
      const count = COUNTED.exec(item.text)?.[1];
      if (!count) continue;
      item.text = item.text.slice(count.length + 1);
      if (item.quantityMilli === 1000) item.quantityMilli = Number(count) * 1000;
    }
  }
  // The same product on several lines can be read better on one of them.
  const oddities = (text: string) => text.replace(/[\p{L}\d ./%&'-]/gu, '').length;
  const best = (item: PrintedItem) => items.filter((other) => item.code && other.code === item.code).reduce((a, b) => (oddities(b.text) < oddities(a.text) ? b : a), item).text;
  // Creases are read as brackets and quotes.
  return items.map((item) => ({ ...item, text: best(item).replace(/[{}[\]|~_^`"“”©®¥§]/g, '').replace(/ +/g, ' ').trim() || item.text }));
}

/** What the items add up to, or null when a price is missing. */
export function sumItems(items: { minor: number | null }[]): number | null {
  return items.length && items.every((item) => item.minor !== null) ? items.reduce((sum, item) => sum + item.minor!, 0) : null;
}

/** What the items should add up to: the subtotal, or the total without tax. */
export function expectedSum({ subtotal, total, tax }: { subtotal: number | null; total: number | null; tax: number | null }): number | null {
  return subtotal ?? (total === null ? null : total - (tax ?? 0));
}

/** Uses the known sum to settle a single unreadable price, and the sign of a refund's items. */
export function settleItems(items: PrintedItem[], expected: number | null): PrintedItem[] {
  if (expected === null) return items;
  const sum = sumItems(items);
  if (sum !== null && sum !== expected) {
    if (sum === -expected) return items.map((item) => ({ ...item, minor: -item.minor! }));
    // Some minus signs of a return were lost.
    if (expected < 0 && items.reduce((all, item) => all - Math.abs(item.minor!), 0) === expected) return items.map((item) => ({ ...item, minor: -Math.abs(item.minor!) }));
    // Some stores list a coupon below a price that already includes it.
    const bought = items.filter((item) => item.minor! >= 0);
    if (expected > 0 && sumItems(bought) === expected) return bought;
  }
  const unread = items.filter((item) => item.minor === null);
  if (unread.length !== 1) return items;
  const rest = expected - items.reduce((total, item) => total + (item.minor ?? 0), 0);
  // The part of the price that was read isn't kept, so only a believable rest is used.
  return rest > 0 ? items.map((item) => (item.minor === null ? { ...item, minor: rest } : item)) : items;
}
