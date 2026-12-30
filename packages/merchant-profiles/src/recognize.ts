import type { CurrencyCode, NormalizedOcrDocument, PurchaseDate } from '@receipts/domain';
import { assembleLines, parseReceipt, type ParseResult } from '@receipts/receipt-parser';
import { matchMerchant, nameLikeWebsite, type MerchantMatch, type MerchantRecord } from './match.ts';
import { profileToFieldRules, type RecognitionProfile } from './schema.ts';

export interface MerchantCatalog {
  merchants: MerchantRecord[];
  profiles: RecognitionProfile[];
}

export interface RecognitionResult {
  merchant: MerchantMatch;
  /** The name of an unknown store, confirmed by its web address. */
  confirmedName: string | null;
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
  const lines = assembleLines(doc);
  const merchant = matchMerchant(lines, catalog.merchants, catalog.profiles);
  const profile =
    merchant.status === 'matched'
      ? catalog.profiles
          .filter((p) => p.merchantKey === merchant.merchantKey)
          .sort((a, b) => b.version - a.version)[0]
      : undefined;
  const parse = parseReceipt(doc, { ...opts, ...(profile ? { rules: profileToFieldRules(profile) } : {}) });
  const confirmedName = merchant.status === 'unknown' ? nameLikeWebsite(lines) : null;
  return { merchant, confirmedName, profileId: profile?.id ?? null, profileVersion: profile?.version ?? null, parse };
}
