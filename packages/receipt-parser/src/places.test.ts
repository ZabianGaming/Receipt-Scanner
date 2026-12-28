import { textToOcrDocument } from '@receipts/ocr-core';
import { expect, test } from 'vitest';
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
