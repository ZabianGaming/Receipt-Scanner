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
