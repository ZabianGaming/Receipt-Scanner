import { textToOcrDocument } from '@receipts/ocr-core';
import { describe, expect, test } from 'vitest';
import { findDateCandidates } from './dates.ts';
import { assembleLines } from './lines.ts';
import { DEFAULT_DATE_RULES } from './rules.ts';

const lines = (text: string) => assembleLines(textToOcrDocument(text));
const top = (text: string, rules = DEFAULT_DATE_RULES, scan?: { year: number; month: number; day: number }) =>
  findDateCandidates(lines(text), rules, scan)[0];

describe('findDateCandidates', () => {
  test('reads date and time on the same line', () => {
    expect(top('STORE\n12/12/2026 14:05')?.value).toEqual({
      date: { year: 2026, month: 12, day: 12 },
      time: { hour: 14, minute: 5 },
    });
  });

  test('reads 12-hour times', () => {
    expect(top('12/12/2026 2:05 PM')?.value.time).toEqual({ hour: 14, minute: 5 });
  });

  test('maps two-digit years to 20xx', () => {
    expect(top('12/12/26')?.value.date).toEqual({ year: 2026, month: 12, day: 12 });
  });

  test('prefers the transaction date over a return-by date', () => {
    const text = 'STORE\n12/12/2026\nTOTAL 5.00\nRETURN BY 03/12/2027';
    expect(top(text)?.value.date).toEqual({ year: 2026, month: 12, day: 12 });
  });

  test('member-since dates are not the top candidate', () => {
    const text = 'COSTCO\n12/12/2026\nTOTAL 5.00\nMEMBER SINCE 01/01/2019';
    expect(top(text)?.value.date).toEqual({ year: 2026, month: 12, day: 12 });
  });

  test('respects the configured date order', () => {
    expect(top('03/04/26')?.value.date).toEqual({ year: 2026, month: 3, day: 4 });
    expect(top('03/04/26', { ...DEFAULT_DATE_RULES, order: 'DMY' })?.value.date).toEqual({
      year: 2026,
      month: 4,
      day: 3,
    });
  });

  test('rejects impossible dates', () => {
    expect(findDateCandidates(lines('13/25/2026'), DEFAULT_DATE_RULES)).toEqual([]);
  });

  test('reads ISO and month-name dates', () => {
    expect(top('2026-12-12')?.value.date).toEqual({ year: 2026, month: 12, day: 12 });
    expect(top('Dec 12, 2026')?.value.date).toEqual({ year: 2026, month: 12, day: 12 });
    expect(top('12 DEC 2026')?.value.date).toEqual({ year: 2026, month: 12, day: 12 });
  });

  test('flags dates after the scan date', () => {
    const c = top('12/31/2026', DEFAULT_DATE_RULES, { year: 2026, month: 12, day: 21 });
    expect(c?.reasons).toContain('after scan date');
  });

  test('does not read money amounts as dates', () => {
    expect(findDateCandidates(lines('TOTAL 12.12'), DEFAULT_DATE_RULES)).toEqual([]);
  });

  test.each([
    'Nov 12,2026', "NOV 12 '26", 'NOV-12-2026', 'Thursday, November 12th, 2026', 'NOV12 2026', '12-NOV-2026', '12NOV26', '12 Nov 26 11:05', '11 / 12 / 26', '11.12.2026', '2026/11/12',
    '11/l2/2O26', 'DATE:11-12-26', '11/12/2026-11:05',
  ])('reads the format %s', (text) => {
    expect(top(text, DEFAULT_DATE_RULES, { year: 2026, month: 11, day: 20 })?.value.date).toEqual({ year: 2026, month: 11, day: 12 });
  });

  test.each(['NOV 12 11:05', 'NOV 12 10.99', '2 MAY 24CT', 'OIL/IL/OIL', '(404) 555-0123', '2 DEC 12.99'])('%s is not a date', (text) => {
    expect(findDateCandidates(lines(text), DEFAULT_DATE_RULES)).toEqual([]);
  });

  test('takes a time that is alone on the next line, but not opening hours', () => {
    expect(top('SALE 11:05am\nTran # 1234 11/12/26')?.value.time).toEqual({ hour: 11, minute: 5 });
    expect(top('11/12/26\n14:05:33')?.value.time).toEqual({ hour: 14, minute: 5 });
    expect(top('10:00 AM - 4:00 PM\n11/12/26\nOPEN 8:00 AM')?.value.time).toBeNull();
  });
});
