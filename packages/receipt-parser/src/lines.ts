import type { NormalizedOcrDocument } from '@receipts/domain';

export type Region = 'header' | 'body' | 'summary' | 'footer';

export interface ReceiptLine {
  index: number;
  pageIndex: number;
  /** Text exactly as the OCR engine returned it. */
  text: string;
  /** NFKC, uppercase, dashes/NBSP unified, whitespace collapsed. */
  normalized: string;
  region: Region;
  confidence?: number;
}

export interface Candidate<T> {
  value: T;
  lineIndex: number;
  score: number;
  reasons: string[];
}

const MAX_HEADER_LINES = 8;

/** A money-looking amount: digits with a two-digit decimal part, not part of a date or longer number. */
export const MONEY_TOKEN = /(?<![\d/:.,])\(?-?\$?\s?\d{1,3}(?:,\d{3})*[.,]\d{2}(?![\d/:]|[.,]\d|\s?%)-?\)?/g;
const SUMMARY_LABEL = /\b(SUBTOTAL|SUB TOTAL|TOTAL|TAX|BALANCE)\b/;

export function normalizeLineText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

export function hasMoneyToken(normalized: string): boolean {
  MONEY_TOKEN.lastIndex = 0;
  return MONEY_TOKEN.test(normalized);
}

/** Flattens OCR pages into ordered, normalized lines tagged with a receipt region. */
export function assembleLines(doc: NormalizedOcrDocument): ReceiptLine[] {
  const raw: Omit<ReceiptLine, 'region' | 'index'>[] = [];
  for (const page of doc.pages) {
    for (const line of page.lines) {
      const normalized = normalizeLineText(line.text);
      if (normalized === '') continue;
      raw.push({
        pageIndex: page.index,
        text: line.text,
        normalized,
        ...(line.confidence === undefined ? {} : { confidence: line.confidence }),
      });
    }
  }

  const money = raw.map((l) => hasMoneyToken(l.normalized));
  const firstMoney = money.indexOf(true);
  const lastMoney = money.lastIndexOf(true);
  const headerEnd = Math.min(firstMoney === -1 ? raw.length : firstMoney, MAX_HEADER_LINES);

  let summaryStart = -1;
  if (firstMoney !== -1) {
    summaryStart = raw.findIndex((l, i) => i >= headerEnd && i <= lastMoney && SUMMARY_LABEL.test(l.normalized));
  }

  return raw.map((l, i) => {
    let region: Region;
    if (i < headerEnd) region = 'header';
    else if (lastMoney !== -1 && i > lastMoney) region = 'footer';
    else if (summaryStart !== -1 && i >= summaryStart) region = 'summary';
    else region = 'body';
    return { ...l, index: i, region };
  });
}
