import { textToOcrDocument } from '@receipts/ocr-core';
import { describe, expect, test } from 'vitest';
import { assembleLines } from './lines.ts';
import { findTotalCandidates } from './money-fields.ts';
import { DEFAULT_TOTAL_RULES } from './rules.ts';

const totals = (text: string, rules = DEFAULT_TOTAL_RULES) =>
  findTotalCandidates(assembleLines(textToOcrDocument(text)), rules, 'USD');

describe('findTotalCandidates', () => {
  test('ignores subtotal, tax, cash and change lines', () => {
    const c = totals('ITEM 80.00\nSUBTOTAL 80.00\nTAX 7.52\nTOTAL 87.52\nCASH 100.00\nCHANGE 12.48');
    expect(c.map((x) => x.value.minor)).toEqual([8752]);
  });
  test('a savings line containing TOTAL is excluded', () => {
    expect(totals('ITEM 92.52\nTOTAL SAVINGS 5.00\nTOTAL 87.52')[0]?.value.minor).toBe(8752);
  });
  test('reads the amount from the next line when the label line has none', () => {
    expect(totals('ITEM 87.52\nTOTAL\n87.52')[0]?.value.minor).toBe(8752);
  });
  test('rejects negatives when the rules disallow them', () => {
    expect(totals('REFUND TOTAL -24.97', { ...DEFAULT_TOTAL_RULES, allowNegative: false })).toEqual([]);
  });
  test('ranks the last summary total highest', () => {
    const c = totals('ITEM 10.00\nSUBTOTAL 10.00\nTOTAL 10.70\nBALANCE DUE 10.70');
    // The bonus prefers a non-"DUE" total: DUE lines are often a balance after another tender.
    expect(c[0]?.lineIndex).toBe(2);
    expect(c[0]?.value.minor).toBe(1070);
  });
  test('a next-line amount containing zeros is used', () => {
    expect(totals('ITEM 10.00\nTOTAL\n10.00')[0]?.value.minor).toBe(1000);
  });
});
