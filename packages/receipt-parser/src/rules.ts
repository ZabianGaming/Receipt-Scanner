import type { Region } from './lines.ts';

export type DateOrder = 'MDY' | 'DMY' | 'YMD';

export interface DateRules {
  order: DateOrder;
  preferRegions: Region[];
  penaltyKeywords: string[];
}

export const DEFAULT_DATE_RULES: DateRules = {
  order: 'MDY',
  preferRegions: ['header', 'summary', 'footer'],
  penaltyKeywords: [
    'RETURN', 'RETURNS', 'EXPIRES', 'EXP', 'VALID', 'THRU', 'THROUGH', 'USE BY', 'BEST BY',
    'MEMBER SINCE', 'REPRINT', 'PROMO', 'OFFER', 'ENDS',
  ],
};

function phraseRegex(phrase: string, flags = ''): RegExp {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
  return new RegExp(`(?<![A-Z0-9])${escaped}(?![A-Z0-9])`, flags);
}

/** Whole-word, whole-phrase test against an already-normalized line. */
export function containsPhrase(normalized: string, phrase: string): boolean {
  return phraseRegex(phrase).test(normalized);
}

/** [start, end) spans of every whole-word occurrence of `phrase`. */
export function phraseSpans(normalized: string, phrase: string): [number, number][] {
  return [...normalized.matchAll(phraseRegex(phrase, 'g'))].map((m) => [m.index, m.index + m[0].length]);
}

export interface TotalRules {
  positiveLabels: string[];
  excludeLabels: string[];
  preferRegions: Region[];
  allowNegative: boolean;
}

export const DEFAULT_TOTAL_RULES: TotalRules = {
  positiveLabels: [
    'TOTAL', 'GRAND TOTAL', 'TOTAL SALE', 'AMOUNT DUE', 'TOTAL DUE', 'BALANCE DUE',
    'TOTAL INCL TAX', 'TOTAL INC TAX', 'TOTAL INCLUDING TAX', 'TOTAL AFTER TAX',
  ],
  excludeLabels: [
    'SUBTOTAL', 'SUB TOTAL', 'SUB-TOTAL', 'TOTAL SAVINGS', 'YOU SAVED', 'SAVINGS', 'TAX', 'TOTAL TAX',
    'CHANGE', 'CHANGE DUE', 'CASH', 'TENDERED', 'TOTAL ITEMS', 'ITEMS',
    'DISCOUNT', 'DISCOUNTS', 'COUPON', 'COUPONS', 'POINTS', 'REWARDS',
  ],
  preferRegions: ['summary'],
  allowNegative: true,
};

export interface FieldRules {
  date: DateRules;
  total: TotalRules;
  subtotalLabels: string[];
  taxLabels: string[];
  storeNumberLabels: string[];
}

export const DEFAULT_FIELD_RULES: FieldRules = {
  date: DEFAULT_DATE_RULES,
  total: DEFAULT_TOTAL_RULES,
  subtotalLabels: ['SUBTOTAL', 'SUB TOTAL', 'SUB-TOTAL'],
  taxLabels: ['TAX', 'SALES TAX', 'TOTAL TAX', 'HST', 'GST', 'VAT'],
  storeNumberLabels: ['STORE', 'STORE #', 'ST #', 'ST#'],
};
