import { expect, test } from 'vitest';
import { amountInput, milliText, printedStoreNumber, readableName, readAmount, readMilli, today } from './format.ts';

test.each([
  ['', null], ['12', 1200], ['12.5', 1250], ['$1,234.56', 123456], ['.99', 99], ['12,50', 1250], ['0', 0], ['19.99', 1999],
  ['abc', undefined], ['1.234', undefined], ['1,23,456', undefined], ['-5', undefined], ['.', undefined],
])('readAmount(%j) is %j', (text, minor) => expect(readAmount(text)).toBe(minor));

test('an amount can be shown for editing and read back', () => {
  for (const minor of [0, 1, 99, 1999, 123456]) expect(readAmount(amountInput(minor))).toBe(minor);
  expect(amountInput(-1999)).toBe('19.99');
});

test.each([['', null], ['14.459', 14459], ['$2.69', 2690], ['3', 3000], ['.5', 500], ['2,699', 2699], ['2.6999', undefined], ['x', undefined], ['.', undefined]])(
  'readMilli(%j) is %j', (text, milli) => expect(readMilli(text)).toBe(milli),
);
test('thousandths can be shown and read back', () => {
  for (const milli of [1, 999, 2699, 14459]) expect(readMilli(milliText(milli))).toBe(milli);
});

test('printed names become readable', () => {
  expect(["JOE'S DELI #12", 'BED BATH AND BEYOND', '** CAFE LUNA **', 'iStore', 'AB-CD CO.'].map(readableName)).toEqual(["Joe's Deli", 'Bed Bath and Beyond', 'Cafe Luna', 'iStore', 'Ab-Cd Co.']);
});

test('a store number is not part of the name', () => {
  const printed = ['x RaceWay 0947', 'CORNER FUEL STORE 1234', 'JOE\'S DELI #12', 'PIER 1', 'FOREVER 21', 'J CREW', 'A & P'];
  expect(printed.map(readableName)).toEqual(['RaceWay', 'Corner Fuel', "Joe's Deli", 'Pier 1', 'Forever 21', 'J Crew', 'A & P']);
  expect(printed.map(printedStoreNumber)).toEqual(['0947', '1234', '12', '', '', '', '']);
  expect(printedStoreNumber('TARGET ATLANTA GA 30303')).toBe('');
});

test('today is the local day', () => expect(today(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05'));
