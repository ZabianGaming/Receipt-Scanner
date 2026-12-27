import { expect, test } from 'vitest';
import { amountInput, readableName, readAmount, today } from './format.ts';

test.each([
  ['', null], ['12', 1200], ['12.5', 1250], ['$1,234.56', 123456], ['.99', 99], ['12,50', 1250], ['0', 0], ['19.99', 1999],
  ['abc', undefined], ['1.234', undefined], ['1,23,456', undefined], ['-5', undefined], ['.', undefined],
])('readAmount(%j) is %j', (text, minor) => expect(readAmount(text)).toBe(minor));

test('an amount can be shown for editing and read back', () => {
  for (const minor of [0, 1, 99, 1999, 123456]) expect(readAmount(amountInput(minor))).toBe(minor);
  expect(amountInput(-1999)).toBe('19.99');
});

test('printed names become readable', () => {
  expect(["JOE'S DELI #12", 'BED BATH AND BEYOND', '** CAFE LUNA **', 'iStore', 'AB-CD CO.'].map(readableName)).toEqual(["Joe's Deli", 'Bed Bath and Beyond', 'Cafe Luna', 'iStore', 'Ab-Cd Co.']);
});

test('today is the local day', () => expect(today(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05'));
