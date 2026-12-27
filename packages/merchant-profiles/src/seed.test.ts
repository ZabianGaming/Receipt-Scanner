import { textToOcrDocument } from '@receipts/ocr-core';
import { assembleLines } from '@receipts/receipt-parser';
import { expect, test } from 'vitest';
import { matchMerchant } from './match.ts';
import { compactMerchantText } from './normalize.ts';
import { SEED_MERCHANTS } from './seed.ts';

test('every built-in merchant is recognized by its own name and by nobody else', () => {
  for (const { key, canonicalName, aliases } of SEED_MERCHANTS) {
    for (const name of [canonicalName, ...aliases]) {
      const lines = assembleLines(textToOcrDocument(`${name}\n123 Main St\nTHING 1.00\nTOTAL 1.00`));
      expect(matchMerchant(lines, SEED_MERCHANTS, []).merchantKey, name).toBe(key);
    }
  }
});

test('names are distinct', () => {
  expect(new Set(SEED_MERCHANTS.map((m) => m.key)).size).toBe(SEED_MERCHANTS.length);
  expect(new Set(SEED_MERCHANTS.map((m) => compactMerchantText(m.canonicalName))).size).toBe(SEED_MERCHANTS.length);
});
