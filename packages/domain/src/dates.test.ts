import { describe, expect, test } from 'vitest';
import {
  comparePurchaseDates,
  daysBetween,
  makePurchaseDate,
  parseIsoPurchaseDate,
  purchaseDateToIso,
} from './dates.ts';

describe('purchase dates', () => {
  test('rejects impossible calendar dates', () => {
    expect(makePurchaseDate(2026, 2, 30)).toBeNull();
    expect(makePurchaseDate(2026, 13, 1)).toBeNull();
    expect(makePurchaseDate(2100, 2, 29)).toBeNull();
  });
  test('accepts leap days', () => {
    expect(makePurchaseDate(2028, 2, 29)).toEqual({ year: 2028, month: 2, day: 29 });
  });
  test('formats ISO with padding', () => {
    expect(purchaseDateToIso({ year: 2026, month: 1, day: 5 })).toBe('2026-01-05');
  });
  test('parses ISO and rejects bad input', () => {
    expect(parseIsoPurchaseDate('2026-12-12')).toEqual({ year: 2026, month: 12, day: 12 });
    expect(parseIsoPurchaseDate('2026-02-30')).toBeNull();
    expect(parseIsoPurchaseDate('12/12/2026')).toBeNull();
  });
  test('daysBetween counts calendar days', () => {
    expect(daysBetween({ year: 2026, month: 12, day: 12 }, { year: 2026, month: 12, day: 21 })).toBe(9);
    expect(daysBetween({ year: 2026, month: 12, day: 31 }, { year: 2027, month: 1, day: 1 })).toBe(1);
    expect(daysBetween({ year: 2028, month: 3, day: 1 }, { year: 2028, month: 2, day: 28 })).toBe(-2);
  });
  test('compares dates', () => {
    const a = { year: 2026, month: 1, day: 1 };
    const b = { year: 2026, month: 1, day: 2 };
    expect(comparePurchaseDates(a, b)).toBe(-1);
    expect(comparePurchaseDates(b, a)).toBe(1);
    expect(comparePurchaseDates(a, { ...a })).toBe(0);
  });
});
