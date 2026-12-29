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

  test.each(['VISIT WWW.HOMEDEPOT.COM/SURVEY', 'at homedepot.com', 'HOMEDEP0T . COM'])('a web address identifies a store whose name is missing: %s', (line) => {
    expect(match(`~ x |\nITEM 1.00\nTOTAL 1.00\n${line}`)).toMatchObject({ status: 'matched', merchantKey: 'home-depot', by: 'web', rawText: null });
  });
  test('web addresses of other companies are ignored', () => {
    for (const lines of ['GUEST@HOMEDEPOT.COM', 'HOMEDEPOT.COM GIFT CARD COUPON', 'HOMEDEPOT.COM\nWALMART.COM']) {
      expect(match(`~ x |\nITEM 1.00\nTOTAL 1.00\n${lines}`).status, lines).toBe('unknown');
    }
    expect(match('PUBLIX\nITEM 1.00\nTOTAL 1.00\nWALMART.COM').merchantKey).toBe('publix');
  });

  test('a survey website or "your local store" is enough', () => {
    const own = TEST_MERCHANTS.map((m) => (m.key === 'walmart' ? { ...m, surveys: ['tellwalmart'] } : m));
    const matchWith = (line: string) => matchMerchant(assembleLines(textToOcrDocument(`~ x |\nITEM 1.00\nTOTAL 1.00\n${line}`)), own, []);
    for (const line of ['tellwalmart.com', 'tellwalmart ,', 'te1lwalmart.com']) expect(matchWith(line), line).toMatchObject({ merchantKey: 'walmart', by: 'survey' });
    expect(matchWith('Call your local Publix Store')).toMatchObject({ merchantKey: 'publix', by: 'name' });
    expect(matchWith('Try Publix soda').status).toBe('unknown');
  });

  const places = (own: Record<string, string[]>) => TEST_MERCHANTS.map((m) => ({ ...m, places: own[m.key] ?? [] }));
  const matchAt = (text: string, own: Record<string, string[]>) => matchMerchant(assembleLines(textToOcrDocument(text)), places(own), []);
  test('a known phone number or address identifies a store whose name is missing', () => {
    const known = { publix: ['tel:4045550123', 'at:100 TEST 30303'] };
    expect(matchAt('~ x |\n(404) 555-0123\nITEM 1.00\nTOTAL 1.00', known)).toMatchObject({ merchantKey: 'publix', by: 'phone' });
    expect(matchAt('~ x |\n100 Test Rd\nAtlanta, GA 30303\nITEM 1.00\nTOTAL 1.00', known)).toMatchObject({ merchantKey: 'publix', by: 'address' });
    // The name on the receipt counts more than who was at that address before.
    expect(matchAt('HOME DEPOT\n(404) 555-0123\nITEM 1.00\nTOTAL 1.00', known)).toMatchObject({ merchantKey: 'home-depot', by: 'name' });
    expect(matchAt('~ x |\n(404) 555-0123\nITEM 1.00\nTOTAL 1.00', { publix: ['tel:4045550123'], walmart: ['tel:4045550123'] }).status).toBe('unknown');
  });
});
