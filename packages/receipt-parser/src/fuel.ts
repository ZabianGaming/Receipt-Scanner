import type { ReceiptLine } from './lines.ts';

/** Fuel that was bought. Gallons and price are in thousandths. */
export interface Fuel {
  gallonsMilli: number;
  priceMilli: number;
  minor: number;
}

const MIN_PRICE = 500;
const MAX_PRICE = 15_000;
const MAX_GALLONS = 300_000;

const FUEL_WORD = /\b(?:UNLEADED|UNLD|GASOLINE|DIESEL|FUEL(?! ?(?:POINT|PERK|REWARD|SAVER|SAVING))|GALLONS?|GALS?|PPG)\b/;
/** Words that mean fuel even when the numbers can't be read. "Gallon" alone also appears on milk and paint. */
const SURE = [/\bUNLEADED\b/, /\bUNLD\b/, /\bGASOLINE\b/, /\bPUMP\b[^]*\b(?:GALLONS|FUEL(?! ?(?:POINT|PERK|REWARD|SAVER|SAVING))|DIESEL|REGUL\w*)\b/];

// Three decimals, as pumps print them. The last digit is sometimes read apart from the others.
const THOUSANDTHS = /(?<![\d.,])(\d{1,3})[.,](\d{2} ?\d)(?![\d.,]\d|\d)/g;
const CENTS = /(?<![\d.,])(\d{1,3}(?:,\d{3})*)[.,](\d{2})(?!\d)/g;

interface Printed {
  milli: number;
  order: number;
  isPrice: boolean;
  isGallons: boolean;
}

/**
 * Finds gallons and a price per gallon that multiply to an amount on the receipt. That check makes this
 * safe to trust, unlike the words alone.
 */
export function findFuel(lines: ReceiptLine[]): Fuel | null {
  if (!lines.some((line) => FUEL_WORD.test(line.normalized))) return null;
  const printed: Printed[] = [];
  const amounts = new Set<number>();
  for (const { normalized: text } of lines) {
    for (const match of text.matchAll(THOUSANDTHS)) {
      const before = text.slice(0, match.index);
      const after = text.slice(match.index + match[0].length);
      const isPrice = /\$ ?$|(?:PRICE|PPG)\W*(?:G|GAL|GALLON)?\W*$/.test(before) || /^ ?(?:\/|PER) ?G/.test(after);
      printed.push({
        milli: Number(match[1]) * 1000 + Number(match[2]!.replace(' ', '')),
        order: printed.length,
        isPrice,
        isGallons: !isPrice && (/\bGAL(?:LON)?S?\W*$/.test(before) || /^ ?GAL/.test(after)),
      });
    }
    for (const match of text.matchAll(CENTS)) amounts.add(Number(match[1]!.replaceAll(',', '')) * 100 + Number(match[2]));
  }
  // Column titles say which number comes first. Gallons do on most receipts.
  const titles = lines.map((line) => line.normalized).join(' ');
  const gallonsAt = titles.replace(/(?:PRICE ?)?(?:\/|\bPER\b) ?GAL(?:LON)?/g, (text) => '-'.repeat(text.length)).search(/\bGAL(?:LON)?S?\b/);
  const priceAt = titles.search(/\bPRICE\b|\bPPG\b/);
  const priceFirst = priceAt >= 0 && gallonsAt >= 0 && priceAt < gallonsAt;

  let best: { fuel: Fuel; score: number } | null = null;
  for (const gallons of printed) {
    for (const price of printed) {
      if (gallons === price || price.milli < MIN_PRICE || price.milli > MAX_PRICE || !gallons.milli || gallons.milli > MAX_GALLONS) continue;
      const exact = (gallons.milli * price.milli) / 10_000;
      const minor = [Math.round(exact), Math.floor(exact), Math.ceil(exact)].find((amount) => amounts.has(amount));
      if (!minor) continue;
      const score = Number(price.isPrice) + Number(gallons.isGallons) - Number(price.isGallons) - Number(gallons.isPrice)
        + (price.order < gallons.order === priceFirst ? 0.5 : 0) + (price.milli % 10 === 9 ? 0.25 : 0);
      if (!best || score > best.score) best = { fuel: { gallonsMilli: gallons.milli, priceMilli: price.milli, minor }, score };
    }
  }
  return best?.fuel ?? null;
}

/** Whether the words alone say that fuel was bought. */
export function mentionsFuel(lines: ReceiptLine[]): boolean {
  const text = lines.map((line) => line.normalized).join('\n');
  return SURE.some((words) => words.test(text));
}
