import { parseMoneyToMinor, type CurrencyCode, type Money } from '@receipts/domain';
import type { Candidate, ReceiptLine } from './lines.ts';
import { phraseSpans, type TotalRules } from './rules.ts';

/** Amount tokens, tolerant of OCR O/S-for-digit confusion (repaired by parseMoneyToMinor). */
const AMOUNT = /(?<![A-Z\d/.,])\(?-?\$?\s?[\dOS]+(?:,[\dOS]{3})*[.,][\dOS]{2}(?![\dOS]|[.,/]\d|\s?%)-?\)?/g;

/** "TOTAL" or "SUBTOTAL" in faded print or below a pen line, such as "TOTFIL", "TOTAI" or "SUBTOFAL". */
const FADED_TOTAL = /(?<![A-Z])(SUB)?(TO[TF][A-Z]{0,2}[L1I|!])(?![A-Z])/g;

/** Labels are matched with OCR zeros read as the letter O ("T0TAL" → "TOTAL"). */
export function labelText(normalized: string): string {
  return normalized.replace(/0/g, 'O').replace(FADED_TOTAL, (_all, sub: string = '', word: string) => sub + 'TOTAL'.padEnd(word.length));
}

export function lastAmount(normalized: string, currency: CurrencyCode): Money | null {
  let found: Money | null = null;
  for (const m of normalized.matchAll(AMOUNT)) {
    const parsed = parseMoneyToMinor(m[0], currency);
    if (parsed) found = parsed;
  }
  return found;
}

const longestFirst = (labels: string[]) => [...labels].sort((a, b) => b.length - a.length);

/**
 * Amounts on lines carrying one of `rules.positiveLabels` (whole words) and none of
 * `rules.excludeLabels`. The amount is the last one on the line, else the next line
 * when that line is a bare amount.
 */
export function findLabeledAmountCandidates(
  lines: ReceiptLine[],
  rules: TotalRules,
  currency: CurrencyCode,
): Candidate<Money>[] {
  const positives = longestFirst(rules.positiveLabels);
  const out: (Candidate<Money> & { label: string })[] = [];
  lines.forEach((line, i) => {
    const text = labelText(line.normalized);
    let label: string | undefined;
    let span: [number, number] | undefined;
    for (const l of positives) {
      span = phraseSpans(text, l)[0];
      if (span) {
        label = l;
        break;
      }
    }
    if (!label || !span) return;
    // An exclude label only counts outside the matched positive label, so
    // "TOTAL INCL TAX" is a total while "TOTAL TAX" and "SUB-TOTAL" are not.
    const [ps, pe] = span;
    const excluded = rules.excludeLabels.some((l) =>
      phraseSpans(text, l).some(([s, e]) => s < ps || e > pe),
    );
    if (excluded) return;
    let value = lastAmount(line.normalized, currency);
    const next = lines[i + 1];
    if (!value && next && !/[A-Z]{2,}/.test(next.normalized.replace(/\b(USD|CAD|EUR|GBP)\b/, ''))) {
      value = lastAmount(next.normalized, currency);
    }
    if (!value || (!rules.allowNegative && value.minor < 0)) return;
    const reasons = [`label "${label}"`];
    let score = 2;
    if (rules.preferRegions.includes(line.region)) {
      score += 1;
      reasons.push(`in ${line.region}`);
    }
    out.push({ value, lineIndex: line.index, score, reasons, label });
  });
  // "... DUE" lines are often the balance left after another tender (gift card, split
  // payment), so the last-total bonus prefers a non-DUE total when one exists.
  const inSummary = out.filter((c) => lines[c.lineIndex]?.region === 'summary');
  const lastSummary = inSummary.filter((c) => !c.label.endsWith(' DUE')).at(-1) ?? inSummary.at(-1);
  if (lastSummary) {
    lastSummary.score += 0.5;
    lastSummary.reasons.push('last summary total');
  }
  return out
    .sort((a, b) => b.score - a.score || b.lineIndex - a.lineIndex)
    .map(({ label: _label, ...c }) => c);
}

/** Balances that say what is left on a card or account, not what was paid. */
const OTHER_BALANCES = ['GIFT', 'CARD', 'ACCOUNT', 'ACCT', 'EBT', 'SNAP', 'FOOD STAMP', 'REWARD', 'PREVIOUS', 'NEW', 'REMAINING', 'BEGINNING', 'ENDING', 'AVAILABLE', 'CURRENT'];

/** What a card was charged. Part of the total may have been paid another way, so it is only a guess to check. */
const CHARGES = ['VISA', 'MASTERCARD', 'AMEX', 'AMERICAN EXPRESS', 'DISCOVER', 'DEBIT', 'AMT', 'AMOUNT'];

/** The amount that at least two lines say a card was charged, or null. */
export function repeatedCharge(lines: ReceiptLine[], rules: TotalRules, currency: CurrencyCode): Money | null {
  const amounts = findLabeledAmountCandidates(lines, { ...rules, positiveLabels: CHARGES, excludeLabels: [...rules.excludeLabels, ...rules.positiveLabels, 'GIFT', 'BALANCE'] }, currency).map((c) => c.value);
  return amounts.find((one, i) => one.minor > 0 && amounts.some((other, n) => n !== i && other.minor === one.minor)) ?? null;
}

export function findTotalCandidates(lines: ReceiptLine[], rules: TotalRules, currency: CurrencyCode): Candidate<Money>[] {
  // Some grocery stores print the total as "**** BALANCE". It counts less than a line that says "total".
  const balances = findLabeledAmountCandidates(lines, { ...rules, positiveLabels: ['BALANCE'], excludeLabels: [...rules.excludeLabels, ...rules.positiveLabels, ...OTHER_BALANCES] }, currency)
    .filter((c) => c.value.minor !== 0)
    .map((c) => ({ ...c, score: c.score - 1 }));
  const charges = findLabeledAmountCandidates(lines, { ...rules, positiveLabels: CHARGES, excludeLabels: [...rules.excludeLabels, ...rules.positiveLabels, 'GIFT', 'BALANCE'] }, currency)
    .filter((c) => c.value.minor !== 0)
    .map((c) => ({ ...c, score: 1 }));
  return [...findLabeledAmountCandidates(lines, rules, currency), ...balances, ...charges].sort((a, b) => b.score - a.score);
}
