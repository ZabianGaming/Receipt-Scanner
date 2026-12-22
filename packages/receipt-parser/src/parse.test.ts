import { textToOcrDocument } from '@receipts/ocr-core';
import { describe, expect, test } from 'vitest';
import { parseReceipt } from './parse.ts';

const parse = (text: string) => parseReceipt(textToOcrDocument(text));

describe('parseReceipt', () => {
  test('reads total, subtotal and tax without warnings', () => {
    const r = parse('SHOP\n12/12/2026\nITEM 80.00\nSUBTOTAL 80.00\nTAX 7.52\nTOTAL 87.52\nCASH 100.00\nCHANGE 12.48');
    expect(r.total.value?.minor).toBe(8752);
    expect(r.subtotal.value?.minor).toBe(8000);
    expect(r.tax.value?.minor).toBe(752);
    expect(r.warnings).toEqual([]);
    expect(r.total.confidence).toBe('high');
  });

  test('marks negative totals as refunds', () => {
    const r = parse('SHOP\nRETURN ITEM -24.97\nREFUND TOTAL -24.97');
    expect(r.total.value?.minor).toBe(-2497);
    expect(r.isRefund).toBe(true);
  });

  test('keeps zero totals', () => {
    expect(parse('SHOP\nITEM 0.00\nTOTAL 0.00').total.value?.minor).toBe(0);
  });

  test('leaves a missing total unknown with a warning', () => {
    const r = parse('SHOP\nITEM 5.00\nTHANK YOU');
    expect(r.total.value).toBeNull();
    expect(r.total.confidence).toBe('none');
    expect(r.warnings.join(' ')).toMatch(/total/);
  });

  test('warns when subtotal + tax does not equal total', () => {
    const r = parse('SHOP\nITEM 80.00\nSUBTOTAL 80.00\nTAX 7.52\nTOTAL 90.00');
    expect(r.total.value?.minor).toBe(9000);
    expect(r.warnings).toContain('total does not equal subtotal + tax');
  });

  test('repairs OCR letter/digit confusion in labels and amounts', () => {
    expect(parse('SHOP\nITEM 80.52\nT0TAL 8O.52').total.value?.minor).toBe(8052);
  });

  test.each(['', '§§§ ——', ' \n\n'])('junk input %j yields all-null fields with warnings', (text) => {
    const r = parse(text);
    expect([r.merchantText.value, r.date.value, r.total.value, r.subtotal.value, r.tax.value, r.storeNumber.value]).toEqual(
      [null, null, null, null, null, null],
    );
    expect(r.warnings.length).toBeGreaterThan(0);
  });

  test('takes the merchant text from the header, skipping address and phone lines', () => {
    const r = parse('2455 PACES FERRY RD\n(770) 555-0100\nTHE HOME DEPOT\nITEM 1.00\nTOTAL 1.00');
    expect(r.merchantText.value).toBe('THE HOME DEPOT');
    expect(parse('THE HOME DEPOT\n2455 PACES FERRY RD\n(770) 555-0100\nTOTAL 1.00').merchantText.value).toBe(
      'THE HOME DEPOT',
    );
  });

  test('reads the store number', () => {
    expect(parse('HOME DEPOT\nSTORE #0117\nTOTAL 1.00').storeNumber.value).toBe('0117');
  });

  test('preserves an explicit foreign currency and warns', () => {
    const r = parse('SHOP\nITEM 23.45\nTOTAL CAD 23.45');
    expect(r.total.value).toEqual({ minor: 2345, currency: 'CAD' });
    expect(r.warnings).toContain('currency differs from default');
  });

  test('does not use a date that only appears after the scan date', () => {
    const r = parseReceipt(textToOcrDocument('SHOP\n12/31/2026\nTOTAL 1.00'), {
      scanDate: { year: 2026, month: 12, day: 21 },
    });
    expect(r.date.value).toBeNull();
    expect(r.date.candidates).toHaveLength(1);
  });

  test('records the parser version', () => {
    expect(parse('X').parserVersion).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
