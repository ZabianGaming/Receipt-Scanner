import { parseMoneyToMinor, type CurrencyCode, type Money } from '@receipts/domain';
import type { Candidate, ReceiptLine } from './lines.ts';
import { containsPhrase, type TotalRules } from './rules.ts';

/** Amount tokens, tolerant of OCR O/S-for-digit confusion (repaired by parseMoneyToMinor). */
const AMOUNT = /(?<![A-Z\d/.,])\(?-?\$?\s?[\dOS]+(?:,[\dOS]{3})*[.,][\dOS]{2}(?![\dOS]|[.,/]\d)-?\)?/g;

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
  const out: Candidate<Money>[] = [];
  lines.forEach((line, i) => {
    const text = labelText(line.normalized);
    if (rules.excludeLabels.some((l) => containsPhrase(text, l))) return;
    const label = positives.find((l) => containsPhrase(text, l));
    if (!label) return;
    let value = lastAmount(line.normalized, currency);
    const next = lines[i + 1];
    if (!value && next && !/[A-Z]{2,}/.test(labelText(next.normalized).replace(/\b(USD|CAD|EUR|GBP)\b/, ''))) {
      value = lastAmount(next.normalized, currency);
    }
    if (!value || (!rules.allowNegative && value.minor < 0)) return;
    const reasons = [`label "${label}"`];
    let score = 2;
    if (rules.preferRegions.includes(line.region)) {
      score += 1;
      reasons.push(`in ${line.region}`);
    }
    out.push({ value, lineIndex: line.index, score, reasons });
  });
  const lastSummary = out.filter((c) => lines[c.lineIndex]?.region === 'summary').at(-1);
  if (lastSummary) {
    lastSummary.score += 0.5;
    lastSummary.reasons.push('last summary total');
  }
  return out.sort((a, b) => b.score - a.score || b.lineIndex - a.lineIndex);
}

export function findTotalCandidates(lines: ReceiptLine[], rules: TotalRules, currency: CurrencyCode): Candidate<Money>[] {
  return findLabeledAmountCandidates(lines, rules, currency);
}
