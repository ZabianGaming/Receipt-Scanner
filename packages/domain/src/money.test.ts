import { describe, expect, test } from 'vitest';
import { formatMoney, money, parseMoneyToMinor } from './money.ts';

describe('parseMoneyToMinor', () => {
  test.each([
    ['87.52', 8752],
    ['$87.52', 8752],
    ['$ 87.52', 8752],
    ['1,234.56', 123456],
    ['-24.97', -2497],
    ['24.97-', -2497],
    ['(24.97)', -2497],
    ['0.00', 0],
    ['87,52', 8752],
    ['8O.52', 8052],
    ['8o.52', 8052],
    ['S 7.52', 752],
  ])('%s -> %i', (input, expected) => {
    expect(parseMoneyToMinor(input)?.minor).toBe(expected);
  });

  test.each(['87.5', 'abc', '', '1.2.3', 'SOS.OO', 'S7.52'])('%s -> null', (input) => {
    expect(parseMoneyToMinor(input)).toBeNull();
  });

  test('keeps the requested currency', () => {
    expect(parseMoneyToMinor('10.00', 'CAD')).toEqual({ minor: 1000, currency: 'CAD' });
  });
});

describe('money', () => {
  test('rejects non-integer minor units', () => {
    expect(() => money(1.5, 'USD')).toThrow(RangeError);
  });
  test('rejects malformed currency codes', () => {
    expect(() => money(100, 'usd')).toThrow(RangeError);
  });
  test('formats USD', () => {
    expect(formatMoney(money(8752, 'USD'))).toBe('$87.52');
  });
  test('formats negative amounts', () => {
    expect(formatMoney(money(-2497, 'USD'))).toBe('-$24.97');
  });
});
