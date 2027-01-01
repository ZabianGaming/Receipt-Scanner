import { textToOcrDocument } from '@receipts/ocr-core';
import { expect, test } from 'vitest';
import { findAddress } from './address.ts';
import { assembleLines } from './lines.ts';
import { placeKeys } from './places.ts';

const keys = (text: string) => placeKeys(assembleLines(textToOcrDocument(text)));

test('finds the phone number and address of the store', () => {
  expect(keys('SHOP\n1200 TEST PKWY SAMPLE CITY,\nSTORE #474 404-555-0123\nMILK 2.00')).toEqual(['tel:4045550123', 'at:1200 TEST PKWY SAMPLE CITY']);
  expect(keys('SHOP\n100 Test Rd.\nAtlanta, GA 30303-1234\n(404) 555-0123\nMILK 2.00')).toEqual(['tel:4045550123', 'at:100 TEST 30303']);
  for (const phone of ['1-404-555-0123', '+1 404.555.0123', '(404)555-0123', 'TEL: 404 555 0123']) expect(keys(`SHOP\n${phone}`), phone).toEqual(['tel:4045550123']);
});

test("leaves out numbers that don't identify the store", () => {
  expect(keys('SHOP\n1-866-226-0100\nMILK 2.00')).toEqual([]);
  expect(keys('SHOP\nMEMBER 404-555-0123\nMILK 2.00')).toEqual([]);
  expect(keys('SHOP\nMILK 2.00\nTOTAL 2.00\n404-555-0123')).toEqual([]);
  expect(keys('SHOP\n12 MAIN ST\nMILK 2.00')).toEqual([]);
  expect(keys('')).toEqual([]);
});

test('leaves out what was read beside the address', () => {
  const address = (text: string) => findAddress(assembleLines(textToOcrDocument(text)));
  expect(address('SHOP\noe 100 Test A Rd\nhe Atlanta, GA 30303')).toEqual({ street: '100 Test A Rd', city: 'Atlanta', state: 'GA', zip: '30303' });
  expect(address('SHOP\n| 100 Test pd, Suite 6\n~ Fort Test, MD 20700')).toEqual({ street: '100 Test Rd, Suite 6', city: 'Fort Test', state: 'MD', zip: '20700' });
  expect(address('SHOP\n100 Test St\nLa Grange, GA 30240')).toMatchObject({ city: 'La Grange' });
});
