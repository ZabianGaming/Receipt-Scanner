import { purchaseDateToIso, type OcrLine, type OcrPage } from '@receipts/domain';
import { dateOn, DEFAULT_FIELD_RULES } from '@receipts/receipt-parser';

/** Reads the part of the page between two heights, from 0 to 1, on its own. Each attempt looks at it in another size. */
export type ReadPart = (top: number, bottom: number, attempt: number) => Promise<OcrLine[]>;

type Placed = OcrLine & { bbox: NonNullable<OcrLine['bbox']> };

/** Text with a date or time, even when some of it was misread. */
const LIKE_DATE = /\d[:/]\d\d|\d{1,2}([/.-])\d{1,2}\1\d/;
const MOST_DATED = 5;
const MOST_UNCLEAR = 6;
const UNCLEAR = 0.7;
const ATTEMPTS = 3;
/** Extra room above and below a line, as part of its height. */
const ROOM = 0.4;

const sure = (line: OcrLine) => line.confidence ?? 0;
function printed(line: OcrLine): string | null {
  const date = dateOn(line.text, DEFAULT_FIELD_RULES.date.order);
  return date && purchaseDateToIso(date);
}

/** Reads one line again until two readings agree on its date, and gives the best of those. */
async function checkLine(line: Placed, read: ReadPart): Promise<OcrLine> {
  const { y0, y1 } = line.bbox;
  const room = ROOM * (y1 - y0);
  const readings: { line: OcrLine; date: string }[] = [];
  const first = printed(line);
  if (first) readings.push({ line, date: first });
  const votes = (date: string) => readings.filter((reading) => reading.date === date).length;
  for (let attempt = 0; attempt < ATTEMPTS && !readings.some(({ date }) => votes(date) > 1); attempt++) {
    // The lines above and below may be in the picture too.
    const own = (await read(Math.max(0, y0 - room), Math.min(1, y1 + room), attempt))
      .filter(({ bbox }) => bbox && Math.min(bbox.y1, y1) - Math.max(bbox.y0, y0) > 0.5 * Math.min(bbox.y1 - bbox.y0, y1 - y0));
    for (const again of own) {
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
  const placed = lines.filter((line): line is Placed => !!line.bbox);
  const dated = placed.filter((line) => printed(line) || LIKE_DATE.test(line.text)).sort((a, b) => Number(!printed(a)) - Number(!printed(b)));
  for (const line of dated.slice(0, MOST_DATED)) lines[lines.indexOf(line)] = await checkLine(line, read);

  const known = lines.map(printed).filter((date) => date !== null);
  if (known.length > 1) return { ...page, lines };
  const fromEnd = ({ bbox }: Placed) => Math.min(bbox.y0, 1 - bbox.y1);
  const unclear = placed.filter((line) => sure(line) < UNCLEAR && !dated.includes(line)).sort((a, b) => fromEnd(a) - fromEnd(b));
  for (const line of unclear.slice(0, known.length ? MOST_UNCLEAR / 2 : MOST_UNCLEAR)) {
    const better = await checkLine(line, read);
    const date = printed(better);
    // Another date, such as that of a coupon, must not compete with the known one.
    if (date && known.every((other) => differs(date, other) <= 1)) lines[lines.indexOf(line)] = better;
  }
  return { ...page, lines };
}
