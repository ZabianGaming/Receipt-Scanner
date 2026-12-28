import { purchaseDateToIso, type OcrLine, type OcrPage } from '@receipts/domain';
import { dateOn, DEFAULT_FIELD_RULES } from '@receipts/receipt-parser';
import { isPlaced, readAgain, sure, withLines, type Placed, type ReadPart } from './reread.ts';

/** Text with a date or time, even when some of it was misread. */
const LIKE_DATE = /\d[:/]\d\d|\d{1,2}([/.-])\d{1,2}\1\d/;
const MOST_DATED = 5;
const MOST_UNCLEAR = 6;
const UNCLEAR = 0.7;
const ATTEMPTS = 3;

function printed(line: OcrLine): string | null {
  const date = dateOn(line.text, DEFAULT_FIELD_RULES.date.order);
  return date && purchaseDateToIso(date);
}

/** Reads one line again until two readings agree on its date, and gives the best of those. */
async function checkLine(line: Placed, read: ReadPart): Promise<OcrLine> {
  const readings: { line: OcrLine; date: string }[] = [];
  const first = printed(line);
  if (first) readings.push({ line, date: first });
  const votes = (date: string) => readings.filter((reading) => reading.date === date).length;
  for (let attempt = 0; attempt < ATTEMPTS && !readings.some(({ date }) => votes(date) > 1); attempt++) {
    for (const again of await readAgain(line, read, attempt)) {
      const date = printed(again);
      if (date) readings.push({ line: again, date });
    }
    if (!readings.length) return line;
  }
  readings.sort((a, b) => votes(b.date) - votes(a.date) || sure(b.line) - sure(a.line));
  const best = readings[0]!;
  return best.date === first ? line : best.line;
}

const differs = (a: string, b: string) => [...a].filter((digit, i) => digit !== b[i]).length;

/**
 * Reads lines with a date again, each on its own. Within a whole page, a line that is larger than
 * the rest is often garbled and digits are mixed up. Unclear lines nearest to the top and bottom are
 * tried when there is no date, or only one, because many receipts print it twice.
 */
export async function checkDates(page: OcrPage, read: ReadPart): Promise<OcrPage> {
  const lines = [...page.lines];
  const placed = lines.filter(isPlaced);
  const dated = placed.filter((line) => printed(line) || LIKE_DATE.test(line.text)).sort((a, b) => Number(!printed(a)) - Number(!printed(b)));
  for (const line of dated.slice(0, MOST_DATED)) lines[lines.indexOf(line)] = await checkLine(line, read);

  const known = lines.map(printed).filter((date) => date !== null);
  if (known.length > 1) return withLines(page, lines);
  const fromEnd = ({ bbox }: Placed) => Math.min(bbox.y0, 1 - bbox.y1);
  const unclear = placed.filter((line) => sure(line) < UNCLEAR && !dated.includes(line)).sort((a, b) => fromEnd(a) - fromEnd(b));
  for (const line of unclear.slice(0, known.length ? MOST_UNCLEAR / 2 : MOST_UNCLEAR)) {
    const better = await checkLine(line, read);
    const date = printed(better);
    // Another date, such as that of a coupon, must not compete with the known one.
    if (date && known.every((other) => differs(date, other) <= 1)) lines[lines.indexOf(line)] = better;
  }
  return withLines(page, lines);
}
