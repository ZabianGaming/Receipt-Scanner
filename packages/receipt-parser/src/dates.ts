import { daysBetween, makePurchaseDate, type LocalTime, type PurchaseDate } from '@receipts/domain';
import { normalizeLineText, type Candidate, type ReceiptLine } from './lines.ts';
import { containsPhrase, type DateOrder, type DateRules } from './rules.ts';

export interface DateValue {
  date: PurchaseDate;
  time: LocalTime | null;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const MON =
  '(JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUNE?|JULY?|AUG(?:UST)?|SEPT?(?:EMBER)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?)\\.?(?![A-Z])';
const NUMERIC = /(?<![\d.,$])(\d{1,4})([/.-])(\d{1,2})\2(\d{2,4})(?![\d]|[.,]\d)/g;
/** Neither a longer number, an amount nor a time. */
const YEAR = '(\\d{4}|\\d{2})(?![\\dA-Z]|[.,:]\\d)';
const MONTH_FIRST = new RegExp(`(?<![A-Z])${MON}[\\s-]*(\\d{1,2})(?:ST|ND|RD|TH)?(?:[\\s,-]+'?|')${YEAR}`, 'g');
const DAY_FIRST = new RegExp(`(?<![\\d.,/:-])(\\d{1,2})(?:ST|ND|RD|TH)?[\\s-]*${MON}[\\s,'-]*${YEAR}`, 'g');
/** A date with slashes or dashes in which a 0 or 1 may have been read as a letter. */
const LETTERED = /(?<![A-Z0-9])[\dOIL|]{1,2}([/-])[\dOIL|]{1,2}\1[\dOIL|]{2,4}(?![A-Z0-9])/g;
/** The M is sometimes read as an H or N. */
const TIME = /(?<!\d)(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP][MHN]?)?(?![\dA-Z])/;

function year(y: string): number {
  return y.length === 2 ? 2000 + Number(y) : Number(y);
}

function numericDate(a: string, b: string, c: string, order: DateOrder): PurchaseDate | null {
  if (a.length === 4) return c.length <= 2 ? makePurchaseDate(Number(a), Number(b), Number(c)) : null;
  if (a.length > 2 || c.length === 3) return null;
  if (order === 'DMY') return makePurchaseDate(year(c), Number(b), Number(a));
  if (order === 'MDY') return makePurchaseDate(year(c), Number(a), Number(b));
  return null;
}

function parseTime(normalized: string): LocalTime | null {
  const m = TIME.exec(normalized);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  const ampm = m[3];
  if (ampm) {
    if (hour < 1 || hour > 12) return null;
    if (ampm.startsWith('P') && hour !== 12) hour += 12;
    if (ampm.startsWith('A') && hour === 12) hour = 0;
  }
  return hour <= 23 && minute <= 59 ? { hour, minute } : null;
}

/** A time that stands alone on the line above or below the date. Opening hours come in pairs. */
const LONE_TIME = /(?<!\d)\d{1,2}:\d{2}(?::\d{2}\s*(?:[AP][MHN]?)?|\s*[AP][MHN]?)(?![\dA-Z])/g;
const OTHER_TIME = /\b(?:OPEN|CLOSED?|CLOSES|HOURS|UNTIL|PICK ?UP|DELIVERY|DUE)\b/;

function timeBeside(line: ReceiptLine | undefined): LocalTime | null {
  if (!line || OTHER_TIME.test(line.normalized)) return null;
  const times = line.normalized.match(LONE_TIME) ?? [];
  return times.length === 1 ? parseTime(times[0]!) : null;
}

const withDigits = (text: string) => text.replace(LETTERED, (date) =>
  date.replace(/\D/g, '').length < 4 ? date : date.replace(/O/g, '0').replace(/[IL|]/g, '1'));

function datesOnLine(text: string, order: DateOrder): PurchaseDate[] {
  const normalized = withDigits(text.replace(/(?<=\d) ?\/ ?(?=\d)/g, '/'));
  const found: PurchaseDate[] = [];
  for (const m of normalized.matchAll(NUMERIC)) {
    const [, a, , b, c] = m;
    const d = numericDate(a!, b!, c!, order);
    if (d) found.push(d);
  }
  for (const m of normalized.matchAll(MONTH_FIRST)) {
    const d = makePurchaseDate(year(m[3]!), MONTHS.indexOf(m[1]!.slice(0, 3)) + 1, Number(m[2]));
    if (d) found.push(d);
  }
  for (const m of normalized.matchAll(DAY_FIRST)) {
    const d = makePurchaseDate(year(m[3]!), MONTHS.indexOf(m[2]!.slice(0, 3)) + 1, Number(m[1]));
    if (d) found.push(d);
  }
  return found;
}

/** The first date printed on a line, whatever it is the date of. */
export function dateOn(text: string, order: DateOrder): PurchaseDate | null {
  return datesOnLine(normalizeLineText(text), order)[0] ?? null;
}

/** Receipts are rarely scanned after years, so such a date is probably misread. */
export const isLongAgo = (date: PurchaseDate, scanDate: PurchaseDate): boolean => daysBetween(date, scanDate) > 2 * 365;

/** Candidate purchase dates, best first. Never invents a date. */
export function findDateCandidates(
  lines: ReceiptLine[],
  rules: DateRules,
  scanDate?: PurchaseDate,
): Candidate<DateValue>[] {
  const out: Candidate<DateValue>[] = [];
  for (const [i, line] of lines.entries()) {
    const dates = datesOnLine(line.normalized, rules.order);
    if (dates.length === 0) continue;
    // Some receipts print "Time:" on its own line below the date.
    const time = parseTime(line.normalized) ?? parseTime(lines.slice(i + 1, i + 3).find((next) => /\bTIME\b/.test(next.normalized))?.normalized ?? '')
      ?? timeBeside(lines[i + 1]) ?? timeBeside(lines[i - 1]);
    const penalty = rules.penaltyKeywords.find((k) => containsPhrase(line.normalized, k));
    for (const date of dates) {
      const reasons: string[] = [];
      let score = 1;
      if (rules.preferRegions.includes(line.region)) {
        score += 1;
        reasons.push(`in ${line.region}`);
      }
      if (time) {
        score += 0.5;
        reasons.push('has time');
      }
      if (penalty) {
        score -= 2;
        reasons.push(`near "${penalty}"`);
      }
      if (scanDate && daysBetween(scanDate, date) > 1) {
        score -= 3;
        reasons.push('after scan date');
      }
      if (scanDate && isLongAgo(date, scanDate)) {
        score -= 1;
        reasons.push('long before the scan');
      }
      out.push({ value: { date, time }, lineIndex: line.index, score, reasons });
    }
  }
  return out.sort((x, y) => y.score - x.score || x.lineIndex - y.lineIndex);
}
