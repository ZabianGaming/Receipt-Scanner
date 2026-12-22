import { textToOcrDocument } from '@receipts/ocr-core';
import { assembleLines } from '@receipts/receipt-parser';
import { describe, expect, test } from 'vitest';
import { matchMerchant } from './match.ts';
import { TEST_MERCHANTS } from './test-catalog.ts';

const match = (text: string) => matchMerchant(assembleLines(textToOcrDocument(text)), TEST_MERCHANTS, []);

describe('matchMerchant', () => {
  test.each(['THE HOME DEPOT', 'HOME DEPOT #0117', 'HOMEDEPOT.COM'])('%s header matches home-depot', (header) => {
    const m = match(`${header}\n123 MAIN ST\nITEM 1.00\nTOTAL 1.00`);
    expect(m.status).toBe('matched');
    expect(m.merchantKey).toBe('home-depot');
    expect(m.rawText).toBe(header);
  });
  test('a similar but different name stays unknown', () => {
    expect(match('HOME GOODS\nITEM 1.00\nTOTAL 1.00').status).toBe('unknown');
  });
  test('a merchant named in an accepted-payment footer is ignored', () => {
    const m = match('PUBLIX\nITEM 1.00\nTOTAL 1.00\nHOME DEPOT GIFT CARD ACCEPTED');
    expect(m.merchantKey).toBe('publix');
    expect(m.status).toBe('matched');
  });
  test('short aliases never match inside longer words', () => {
    expect(match('SHOP\nBPA FREE BOTTLE 1.00\nTOTAL 1.00').merchantKey).toBeNull();
  });
  test('a short alias alone on a header line matches', () => {
    expect(match('BP\nUNLEADED 30.00\nTOTAL 30.00').merchantKey).toBe('bp');
  });
  test('two merchants in the header are ambiguous', () => {
    const m = match('WALMART PUBLIX\nITEM 1.00\nTOTAL 1.00');
    expect(m.status).toBe('ambiguous');
    expect(m.alternatives.map((a) => a.merchantKey).sort()).toEqual(['publix', 'walmart']);
  });
  test('tolerates a single OCR error in a long alias', () => {
    const m = match('THE HOME DEP0T\nITEM 1.00\nTOTAL 1.00');
    expect(m.merchantKey).toBe('home-depot');
    expect(m.evidence.join(' ')).toMatch(/fuzzy/);
  });
  test('a body-only mention is not enough', () => {
    expect(match('SHOP\nWALMART GIFT 1.00\nTOTAL 1.00').status).toBe('unknown');
  });
});
