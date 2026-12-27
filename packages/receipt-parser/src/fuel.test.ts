import { textToOcrDocument } from '@receipts/ocr-core';
import { describe, expect, test } from 'vitest';
import { findAddress } from './address.ts';
import { findFuel, mentionsFuel } from './fuel.ts';
import { assembleLines } from './lines.ts';

const lines = (text: string) => assembleLines(textToOcrDocument(text));
const fuel = (text: string) => findFuel(lines(text));

describe('findFuel', () => {
  const FOUND = { gallonsMilli: 14459, priceMilli: 2699, minor: 3902 };
  test.each([
    ['columns', 'Pump Gallons Price\n8 14.459 $ 2.699\nProduct Amount\nFuel Regul $ 39.02\nTOTAL SALE $ 39.02'],
    ['labels', 'UNLEADED\nGALLONS: 14.459\nPRICE/GAL: 2.699\nFUEL SALE 39.02\nCOLA 2.19\nTOTAL 41.21'],
    ['price first', 'PRICE/GAL $2.699\nGALLONS 14.459\nTOTAL $39.02'],
    ['one line', '14.459 GAL @ 2.699/GAL 39.02'],
    ['a split digit and commas', 'REGULAR FUEL 14,459 G $2.69 9\n39.02'],
  ])('reads %s', (_name, text) => expect(fuel(text)).toEqual(FOUND));

  test('tells gallons from price when both could be either', () => {
    expect(fuel('Gallons Price\n5.129 3.459\nTOTAL 17.74')).toMatchObject({ gallonsMilli: 5129, priceMilli: 3459 });
    expect(fuel('Price Gallons\n3.459 5.129\nTOTAL 17.74')).toMatchObject({ gallonsMilli: 5129, priceMilli: 3459 });
    expect(fuel('FUEL\n3.459 GAL\n@ $5.129\nTOTAL 17.74')).toMatchObject({ gallonsMilli: 3459, priceMilli: 5129 });
  });

  test('numbers that do not multiply out are not trusted', () => {
    const text = 'Pump Gallons Price\n8 14.459 $ 2.699\nFuel Regul $ 89.02';
    expect(fuel(text)).toBeNull();
    expect(mentionsFuel(lines(text))).toBe(true);
  });

  test.each(['WHOLE MILK 1 GALLON 4.19\nTOTAL 4.19', 'BANANAS 2.310 LB @ 0.590\n1.36', 'FUEL POINTS EARNED 45\nTOTAL 45.00', 'SOAP PUMP 3.99\nMILK GALLON 4.00\nFUEL POINTS 9'])('%j is not fuel', (text) => {
    expect(fuel(text)).toBeNull();
    expect(mentionsFuel(lines(text))).toBe(false);
  });
});

describe('findAddress', () => {
  test.each([
    ['RaceWay 0947\n1586 Big A Rd\nToccoa, GA 30577\nTOTAL 1.00', { street: '1586 Big A Rd', city: 'Toccoa', state: 'GA', zip: '30577' }],
    ['SHOP\n12 MAIN ST, ST. PAUL, MN 55101-1234', { street: '12 MAIN ST', city: 'ST. PAUL', state: 'MN', zip: '55101' }],
    ['SHOP\n2455 PACES FERRY RD\nSUITE B\nATLANTA GA 30339', { street: '2455 PACES FERRY RD', city: 'ATLANTA', state: 'GA', zip: '30339' }],
    ['SHOP\nATLANTA, GA 30339', { street: '', city: 'ATLANTA', state: 'GA', zip: '30339' }],
    ['SHOP\n12 EGGS 3.00\nREF 12345', null],
  ])('%j', (text, address) => expect(findAddress(lines(text))).toEqual(address));
});
