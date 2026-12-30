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

test('Ingles is recognized by its slogan', () => {
  const lines = assembleLines(textToOcrDocument('Dei A coord]\nLow Prices...Love The Savings:\n12 TEST RD\nMILK 1.00\nTOTAL 1.00'));
  expect(matchMerchant(lines, SEED_MERCHANTS, []).merchantKey).toBe('ingles');
});

test('names are distinct', () => {
  expect(new Set(SEED_MERCHANTS.map((m) => m.key)).size).toBe(SEED_MERCHANTS.length);
  expect(new Set(SEED_MERCHANTS.map((m) => compactMerchantText(m.canonicalName))).size).toBe(SEED_MERCHANTS.length);
});

test.each([
  ['Cos\n=-WHOLESALE', 'costco'], ['TCO\n=SiEWHOILESALE', 'costco'], ['Whol\nUU Member 111000000123', 'costco'], ['TCO\nUU Mepber 111000000123', 'costco'],
  ['Whol', null], ['WHOLESALE FLOWERS', null], ['UU Member 111000000123', null], ["BJ'S WHOLESALE CLUB\nMember 111000000123", 'bjs-wholesale-club'],
])('a logo that is only read in part needs a second clue: %j', (text, key) => {
  expect(matchMerchant(assembleLines(textToOcrDocument(`${text}\nITEM 1.00\nTOTAL 1.00`)), SEED_MERCHANTS, []).merchantKey).toBe(key);
});
