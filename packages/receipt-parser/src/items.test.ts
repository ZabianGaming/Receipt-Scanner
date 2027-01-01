import { textToOcrDocument } from '@receipts/ocr-core';
import { expect, test } from 'vitest';
import { expectedSum, findItems, settleItems, sumItems } from './items.ts';
import { assembleLines } from './lines.ts';

const find = (text: string) => findItems(assembleLines(textToOcrDocument(text)));
const short = (text: string) => find(text).map(({ text: name, code, quantityMilli, unit, minor }) => [name, code, quantityMilli / 1000 + unit, minor]);

test('a warehouse receipt with codes', () => {
  expect(short(`COSTCO WHOLESALE
Sampletown #12
SELF-CHECKOUT
Member 111222333444
***START OF PRE-SCANNED ITEMS***
T45001 30GALTRASHBAG 7.99 A
E 745002 KS ORG EGGS 9.49 E |
0000331447 / 745002 2.00-
TOTAL NUMBER OF PRE-SCANNED ITEMS=2
SUBTOTAL 15.48
TAX 0.96
**** TOTAL 16.44
VISA 16.44`)).toEqual([
    ['30GALTRASHBAG', '745001', '1', 799],
    ['KS ORG EGGS', '745002', '1', 949],
    ['Discount', '', '1', -200],
  ]);
});

test('a grocery receipt with sections, weights and savings', () => {
  expect(short(`Fernwood
12 Test Pkwy Sample City, GA 30000
STORE #12 770-555-0100
Grocery
A PASTA.RTB C.CH 5.98 B
2 @ 1.50
A YOGURT STRW 3.00 B
Produce
BANANAS
1.25 lb @ 0.60 /lb 0.75 F
GRN ONIONS 0.89 F
AD SAVINGS 1.40
ADVANTAGE CUSTOMER *****1234
TAX 0.20
**** BALANCE 10.82`)).toEqual([
    ['PASTA.RTB C.CH', '', '1', 598],
    ['YOGURT STRW', '', '2', 300],
    ['BANANAS', '', '1.25lb', 75],
    ['GRN ONIONS', '', '1', 89],
  ]);
});

test('a barcode after the name, and a quantity below its item', () => {
  expect(short(`WALMART
GV WHL MLK 007874235186 F 3.48 X
SHELF BRKT 088748004874 11.96 X
2 @ 5.98
PAPER TOWELS <A> 18.97
SUBTOTAL 34.41
TOTAL 35.00`)).toEqual([
    ['GV WHL MLK', '007874235186', '1', 348],
    ['SHELF BRKT', '088748004874', '2', 1196],
    ['PAPER TOWELS', '', '1', 1897],
  ]);
});

test('a price on the next line, several for one price, and small letters', () => {
  expect(short(`Joe's Deli
Turkey Sandwich
9.50
Cola 3 @ 2/5.00 7.50
Subtotal 17.00`)).toEqual([['Turkey Sandwich', '', '1', 950], ['Cola', '', '3', 750]]);
});

test('names with words from the totals are items, and card lines are not', () => {
  expect(short(`SHOP\nTURBOTAX DELUXE 49.99\nVITAMIN C 5.99 T\nTOTAL 55.98\nVISA 55.98\nGIFT WRAP 1.00`)).toEqual([['TURBOTAX DELUXE', '', '1', 4999], ['VITAMIN C', '', '1', 599]]);
  expect(find('PARKING LOT\n12/24/2026 14:05\nTOTAL 12.00\nVISA 12.00')).toEqual([]);
});

test('two of the same product share the better reading, without marks', () => {
  expect(short(`SHOP
745002 30GALT "ASHBAG 7.99 A
745002 30GALTRASHBAG 7.99 A
BOX{ LID| 1.00
TOTAL 16.98`).map(([text]) => text)).toEqual(['30GALTRASHBAG', '30GALTRASHBAG', 'BOX LID']);
});

test('one unreadable price follows from the sum', () => {
  const items = find('SHOP\nBOX LARGE 5.00 A\nBOX SMALL 7.9 A\nSUBTOTAL 12.99\nTAX 1.00');
  expect(items.map((item) => item.minor)).toEqual([500, null]);
  expect(sumItems(items)).toBeNull();
  expect(settleItems(items, 1299).map((item) => item.minor)).toEqual([500, 799]);
  expect(settleItems(items, 400).map((item) => item.minor)).toEqual([500, null]);
});

test('what the items should add up to', () => {
  expect(expectedSum({ subtotal: 900, total: 1000, tax: 50 })).toBe(900);
  expect(expectedSum({ subtotal: null, total: 1000, tax: 50 })).toBe(950);
  expect(expectedSum({ subtotal: null, total: null, tax: 50 })).toBeNull();
  const refund = find('RETURN: CAULK GUN 24.97\nREFUND TOTAL -24.97');
  expect(settleItems(refund, -2497).map((item) => item.minor)).toEqual([-2497]);
});

test('a pump number is not a price', () => {
  expect(find('SHOP\nPUMP No. 09\nPUMP NO.09\nMINTS O.99\nTOTAL 0.99').map(({ text, minor }) => [text, minor])).toEqual([['MINTS', 99]]);
});

test('a coupon that the price already includes', () => {
  const items = find('SHOP\nQty Item Price Amount\nPHOTO CARDS\n1 12345678 40.00 30.00\nCoupon No. 1112223334445556 (10.00)\nSubtotal 30.00');
  expect(items.map((item) => item.minor)).toEqual([3000, -1000]);
  expect(settleItems(items, 3000)).toMatchObject([{ text: 'PHOTO CARDS', code: '12345678', minor: 3000 }]);
  expect(settleItems(items, 2000)).toHaveLength(2);
});

test('the tax column is left out only when the receipt explains it', () => {
  const line = '111222333 VITAMIN T $5.00';
  expect(find(`SHOP\n${line}\nSUBTOTAL $5.00\nT = GA TAX 8.00000 on $5.00 $0.40`)[0]!.text).toBe('VITAMIN');
  expect(find(`SHOP\n${line}\nSUBTOTAL $5.00\nTAX $0.40`)[0]!.text).toBe('VITAMIN T');
});

test('a tax letter B that was read as a digit, and a quantity between a heading and its item', () => {
  expect(short(`Fernwood
Grocery
2 @ 4.25
A SPRING WATER 8.50 8
A PAPER CUPS 2.00 B
A RYE BREAD 3.00 8B
A OAT MILK 4.00 3
TAX 1.00
**** BALANCE 18.50`)).toEqual([
    ['SPRING WATER', '', '2', 850],
    ['PAPER CUPS', '', '1', 200],
    ['RYE BREAD', '', '1', 300],
    ['OAT MILK', '', '1', 400],
  ]);
});

test('a quantity in front of each item, and its barcode below', () => {
  expect(short(`Gift Shop
Item Count: 3
1 MUG BLUE $14.50
400100000111
2 GLASS CLEAR $18.00
400200000222
1 BALL MARKER $2.50
90515000333
Subtotal: $35.00`)).toEqual([
    ['MUG BLUE', '400100000111', '1', 1450],
    ['GLASS CLEAR', '400200000222', '2', 1800],
    ['BALL MARKER', '90515000333', '1', 250],
  ]);
});

test('numbers that belong to the name, and barcodes above their items', () => {
  expect(short('SHOP\n7 UP 2.00\nMILK 3.00\nTOTAL 5.00')).toEqual([['7 UP', '', '1', 200], ['MILK', '', '1', 300]]);
  expect(short('SHOP\n12 CT EGGS 2.00\n2 LITER COLA 3.00\nTOTAL 5.00').map(([name]) => name)).toEqual(['12 CT EGGS', '2 LITER COLA']);
  expect(short('SHOP\n400100000111\nMUG 2.00\n400100000222\nPLATE 3.00\nTOTAL 5.00').map(([, code]) => code)).toEqual(['', '']);
});

test('tax letters that the receipt explains', () => {
  expect(short('SHOP\n007000111 SYRUP B $9.00\n002070222 BIN T $35.00\nSUBTOTAL $44.00\nT = GA TAX 8.00000 on $35.00 $2.80\nB = GA TAX 4.00000 on $9.00 $0.36\nTOTAL $47.16').map(([name]) => name)).toEqual(['SYRUP', 'BIN']);
});
