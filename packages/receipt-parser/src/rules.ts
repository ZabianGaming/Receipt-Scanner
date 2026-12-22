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
    'RETURN', 'RETURNS', 'EXPIRES', 'EXP', 'VALID', 'THRU', 'THROUGH', 'BY',
    'MEMBER SINCE', 'REPRINT', 'PROMO', 'OFFER', 'ENDS',
  ],
};

/** Whole-word, whole-phrase test against an already-normalized line. */
export function containsPhrase(normalized: string, phrase: string): boolean {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
  return new RegExp(`(?<![A-Z0-9])${escaped}(?![A-Z0-9])`).test(normalized);
}

export interface TotalRules {
  positiveLabels: string[];
  excludeLabels: string[];
  preferRegions: Region[];
  allowNegative: boolean;
}

export const DEFAULT_TOTAL_RULES: TotalRules = {
  positiveLabels: ['TOTAL', 'GRAND TOTAL', 'TOTAL SALE', 'AMOUNT DUE', 'TOTAL DUE', 'BALANCE DUE'],
  excludeLabels: [
    'SUBTOTAL', 'SUB TOTAL', 'TOTAL SAVINGS', 'YOU SAVED', 'SAVINGS', 'TAX', 'TOTAL TAX',
    'CHANGE', 'CHANGE DUE', 'CASH', 'TENDERED', 'TOTAL ITEMS', 'ITEMS',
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
