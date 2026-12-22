import { textToOcrDocument } from '@receipts/ocr-core';
import { describe, expect, test } from 'vitest';
import { findDateCandidates } from './dates.ts';
import { assembleLines } from './lines.ts';
import { parseReceipt } from './parse.ts';
import { DEFAULT_DATE_RULES } from './rules.ts';

const parse = (text: string) => parseReceipt(textToOcrDocument(text));

describe('final review fixes', () => {
  test.each([
    ['TOTAL DISCOUNT 5.00'],
    ['TOTAL COUPONS 2.00'],
    ['GIFT CARD 87.52\nBALANCE DUE 0.00'],
  ])('a later %j line does not replace the real total', (after) => {
    expect(parse(`SHOP\nITEM 80.00\nSUBTOTAL 80.00\nTAX 7.52\nTOTAL 87.52\n${after}`).total.value?.minor).toBe(8752);
  });

  test('SUB-TOTAL is never a total candidate', () => {
    const r = parse('SHOP\nITEM 80.00\nSUB-TOTAL 80.00\nTAX 7.52\nTOTAI 87.52');
    expect(r.total.value).toBeNull();
    expect(r.subtotal.value?.minor).toBe(8000);
  });

  test.each(['TOTAL INCL TAX 87.52', 'TOTAL AFTER TAX 87.52'])('%s is the total, not the tax', (line) => {
    const r = parse(`SHOP\nITEM 80.00\n${line}`);
    expect(r.total.value?.minor).toBe(8752);
    expect(r.tax.value).toBeNull();
  });

  test('percentages are not amounts', () => {
    const r = parse('SHOP\nITEM 100.00\nSALES TAX 7.00%\n7.00\nTOTAL 107.00');
    expect(r.tax.value?.minor).toBe(700);
    expect(parse('SHOP\nITEM 1.00\nTAX 7.00 %\nTOTAL 1.07').tax.value).toBeNull();
  });

  test('CAD inside a word does not change the currency', () => {
    const r = parse('PUBLIX\nCADBURY EGG 1.99\nTOTAL 1.99');
    expect(r.total.value).toEqual({ minor: 199, currency: 'USD' });
    expect(r.warnings).not.toContain('currency differs from default');
  });

  test('a currency marker on a line without an amount is ignored', () => {
    expect(parse('SHOP\nWE ACCEPT CAD AT PAR\nITEM 1.99\nTOTAL 1.99').total.value?.currency).toBe('USD');
  });

  test('product words starting with a month abbreviation are not dates', () => {
    const lines = assembleLines(textToOcrDocument('SHOP\nMAYO 2 24 3.99\nMAYONNAISE 1 25 4.99\nMARINARA 3 26 2.49'));
    expect(findDateCandidates(lines, DEFAULT_DATE_RULES)).toEqual([]);
  });

  test('a date printed after SERVED BY is still used', () => {
    const r = parse('CAFE\nSERVED BY: ANNA 12/12/26\nLATTE 4.50\nTOTAL 4.50');
    expect(r.date.value?.date).toEqual({ year: 2026, month: 12, day: 12 });
  });
});
