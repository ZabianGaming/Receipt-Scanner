import type { CurrencyCode, NormalizedOcrDocument, PurchaseDate } from '@receipts/domain';
import { assembleLines, parseReceipt, type ParseResult } from '@receipts/receipt-parser';
import { matchMerchant, type MerchantMatch, type MerchantRecord } from './match.ts';
import { profileToFieldRules, type RecognitionProfile } from './schema.ts';

export interface MerchantCatalog {
  merchants: MerchantRecord[];
  profiles: RecognitionProfile[];
}

export interface RecognitionResult {
  merchant: MerchantMatch;
  profileId: string | null;
  profileVersion: number | null;
  parse: ParseResult;
}

/** Identify the merchant, then parse with its newest profile (or generic rules). */
export function recognizeReceipt(
  doc: NormalizedOcrDocument,
  catalog: MerchantCatalog,
  opts: { currency?: CurrencyCode; scanDate?: PurchaseDate } = {},
): RecognitionResult {
  const merchant = matchMerchant(assembleLines(doc), catalog.merchants, catalog.profiles);
  const profile =
    merchant.status === 'matched'
      ? catalog.profiles
          .filter((p) => p.merchantKey === merchant.merchantKey)
          .sort((a, b) => b.version - a.version)[0]
      : undefined;
  const parse = parseReceipt(doc, { ...opts, ...(profile ? { rules: profileToFieldRules(profile) } : {}) });
  return { merchant, profileId: profile?.id ?? null, profileVersion: profile?.version ?? null, parse };
}
