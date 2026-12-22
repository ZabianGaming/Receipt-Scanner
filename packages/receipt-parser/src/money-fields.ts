import { parseMoneyToMinor, type CurrencyCode, type Money } from '@receipts/domain';
import type { Candidate, ReceiptLine } from './lines.ts';
import { phraseSpans, type TotalRules } from './rules.ts';

/** Amount tokens, tolerant of OCR O/S-for-digit confusion (repaired by parseMoneyToMinor). */
const AMOUNT = /(?<![A-Z\d/.,])\(?-?\$?\s?[\dOS]+(?:,[\dOS]{3})*[.,][\dOS]{2}(?![\dOS]|[.,/]\d|\s?%)-?\)?/g;

/** Labels are matched with OCR zeros read as the letter O ("T0TAL" → "TOTAL"). */
export function labelText(normalized: string): string {
  return normalized.replace(/0/g, 'O');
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

export function findTotalCandidates(lines: ReceiptLine[], rules: TotalRules, currency: CurrencyCode): Candidate<Money>[] {
  return findLabeledAmountCandidates(lines, rules, currency);
}
