import type { MerchantSummary } from '@receipts/api/types';
import { CATEGORY } from '@receipts/merchant-profiles';
import { textToOcrDocument } from '@receipts/ocr-core';
import { describe, expect, test } from 'vitest';
import { pdfLines } from './pdf-text.ts';
import { EMPTY_FIELDS, type Draft } from './store.ts';
import { applyReading, merchantCatalog } from './suggest.ts';

const NOW = new Date(2026, 11, 27);
const blank = (): Draft => ({
  id: '', createdAt: '', state: 'reading', version: 0, pages: [], fields: { ...EMPTY_FIELDS }, typed: [], items: [], doubts: {}, merchantText: '', recognition: {}, files: null,
});
function read(text: string, own: MerchantSummary[] = [], draft = blank(), width: number | null = 20) {
  applyReading(draft, textToOcrDocument(text), width, merchantCatalog(own), NOW);
  return draft;
}
const own = (name: string, aliases: string[] = []): MerchantSummary => ({ id: 'own-' + name, name, aliases, categoryId: null, count: 1, lastDate: null });

const DEPOT = 'THE HOME DEPOT #0117\n1 MAIN ST\n12/24/26 02:05 PM\nDRILL 79.00\nSUBTOTAL 79.00\nTAX 5.12\nTOTAL $84.12';

describe('applyReading', () => {
  test('fills in a clear receipt without doubts', () => {
    expect(read(DEPOT)).toMatchObject({
      fields: { merchant: 'Home Depot', purchaseDate: '2026-12-24', purchaseTime: '14:05', totalMinor: 8412, subtotalMinor: 7900, taxMinor: 512, currency: 'USD' },
      doubts: {},
      merchantText: 'THE HOME DEPOT #0117',
    });
  });

  test('never changes what the owner typed', () => {
    const draft = blank();
    draft.fields = { ...EMPTY_FIELDS, merchant: 'My Store', notes: 'gift', totalMinor: null };
    draft.typed = ['merchant', 'notes', 'totalMinor'];
    read('SOME PLACE\nNO AMOUNTS HERE', [], draft);
    expect(draft.fields).toMatchObject({ merchant: 'My Store', notes: 'gift', totalMinor: null });
    expect(draft.doubts).toEqual({ purchaseDate: 'No date was found.' });
  });

  test('leaves unknown values empty and says so', () => {
    expect(read('')).toMatchObject({
      fields: EMPTY_FIELDS,
      doubts: { merchant: 'No merchant name was found.', purchaseDate: 'No date was found.', totalMinor: 'No total was found.', picture: expect.stringContaining('No text') },
    });
  });

  test('asks to check a new merchant, a mismatched total and tiny print', () => {
    const draft = read("JOE'S DELI\n12/24/26\nSUBTOTAL 5.00\nTAX 1.00\nTOTAL 9.00", [], blank(), 6);
    expect(draft.fields.merchant).toBe("Joe's Deli");
    expect(Object.keys(draft.doubts).sort()).toEqual(['merchant', 'picture', 'totalMinor']);
  });

  test("uses the owner's merchants and remembered names first", () => {
    expect(read('HMDPT 0117\nTOTAL 1.00', [own('Home Depot', ['HMDPT'])]).fields.merchant).toBe('Home Depot');
    expect(read(DEPOT, [own('The Depot', ['Home Depot'])]).fields.merchant).toBe('The Depot');
    expect(read(DEPOT, [own('Home Depot')]).fields.merchant).toBe('Home Depot');
  });

  test('gas stations of one chain are one merchant, with the store number kept apart', () => {
    const at = (name: string, own: MerchantSummary[] = []) => read(`${name}\n1586 Big A Rd\nDate: 12/22/26\nTOTAL SALE $ 39.02\nGUEST@RACETRAC.COM`, own);
    expect(at('x RaceWay 0947')).toMatchObject({ fields: { merchant: 'RaceWay', storeNumber: '0947', totalMinor: 3902 }, doubts: {} });
    expect(at('RaceWay 1210').fields).toMatchObject({ merchant: 'RaceWay', storeNumber: '1210' });
    expect(at('CORNER FUEL 0012').fields).toMatchObject({ merchant: 'Corner Fuel', storeNumber: '0012' });
    expect(at('CORNER FUEL 0555', [own('Corner Fuel')])).toMatchObject({ fields: { merchant: 'Corner Fuel', storeNumber: '0555' }, doubts: {} });
  });

  test('finds fuel and the address, and asks when only the words are clear', () => {
    const PUMP = 'RaceWay 0947\n2455 PACES FERRY RD NE\nATLANTA, GA 30339\n12/22/26\nPump Gallons Price\n8 14.459 $ 2.699\nFuel Regul $ 39.02\nTOTAL SALE $ 39.02';
    expect(read(PUMP)).toMatchObject({
      fields: { fuelMinor: 3902, gallonsMilli: 14459, gallonPriceMilli: 2699, categoryId: null, address: '2455 Paces Ferry Rd NE, Atlanta, GA 30339' }, doubts: {},
    });
    const blurry = read(PUMP.replace('14.459', '14.159'));
    expect(blurry.fields).toMatchObject({ fuelMinor: null, gallonsMilli: null, categoryId: CATEGORY.gas });
    expect(Object.keys(blurry.doubts)).toEqual(['categoryId']);
    expect(read('RaceWay 0947\n12/22/26\nCOLA 2.19\nTOTAL 2.19').fields).toMatchObject({ fuelMinor: null, categoryId: null });
  });

  test('recognizes a location it knows, and asks when only an address or web address matched', () => {
    const at = (line: string, places: string[] = []) => read(`~x| i\n${line}\n12/24/26\nMILK 2.00\nTOTAL 2.00`, [{ ...own('Corner Deli'), places }]);
    expect(at('404-555-0123', ['tel:4045550123'])).toMatchObject({ fields: { merchant: 'Corner Deli' }, doubts: {} });
    expect(Object.keys(at('1200 TEST PKWY SAMPLE CITY', ['at:1200 TEST PKWY SAMPLE CITY']).doubts)).toEqual(['merchant']);
    const web = read('~x| i\n12/24/26\nMILK 2.00\nTOTAL 2.00\nTARGET.COM/RETURNS');
    expect(web.fields.merchant).toBe('Target');
    expect(web.doubts.merchant).toContain('web address');
    // The address isn't offered as another name of the store.
    expect(web.merchantText).not.toContain('TARGET');
  });

  test('trusts the name of a new store that its web address confirms', () => {
    const at = (name: string, site: string) => read(`${name}\n1 MAIN ST\n${site}\n12/24/26\nMILK 2.00\nTOTAL 2.00`);
    expect(at('ER PINE-HARDWARE.', 'ww. pine-hardware.com')).toMatchObject({ fields: { merchant: 'Pine-Hardware' }, doubts: {} });
    expect(at('Pine & Oak', 'WWW.PINEANDOAK.COM')).toMatchObject({ fields: { merchant: 'Pine & Oak' }, doubts: {} });
    expect(Object.keys(at('PINE HARDWARE', 'www.othersite.com').doubts)).toEqual(['merchant']);
    expect(Object.keys(at('PINF HARDWARE', 'www.pinehardware.com').doubts)).toEqual(['merchant']);
  });

  test('an exchange is a purchase and a return at once', () => {
    const { fields, items, doubts } = read('TARGET\n12/24/26\nHAT 5.00-\nSUBTOTAL 5.00-\nTAX 0.40-\nRETURN TOTAL 5.40-\nSCARF 8.00\nSUBTOTAL 8.00\nTAX 0.64\nPURCHASE TOTAL 8.64\nEXCHANGE TOTAL 3.24');
    expect(fields).toMatchObject({ kind: 'both', totalMinor: 324, subtotalMinor: 300, taxMinor: 24 });
    expect(items.map((item) => item.minor)).toEqual([-500, 800]);
    expect(doubts).toEqual({});
    expect(read('TARGET\n12/24/26\nTOTAL -12.50').fields.kind).toBe('return');
  });

  test('keeps a refund negative', () => {
    expect(read('TARGET\n12/24/26\nREFUND\nTOTAL -12.50').fields.totalMinor).toBe(-1250);
  });
});

test('pieces of PDF text become lines in reading order', () => {
  const piece = (str: string, x: number, y: number, width = 40) => ({ str, transform: [10, 0, 0, 10, x, y], width, height: 10 });
  const lines = pdfLines([piece('84.12', 150, 101), piece('Home Depot', 20, 180), piece('Total', 20, 100), piece(' ', 0, 50)], 200, 200);
  expect(lines.map((l) => l.text)).toEqual(['Home Depot', 'Total 84.12']);
  expect(lines[1]!.bbox).toEqual({ x0: 0.1, y0: 0.445, x1: 0.95, y1: 0.5 });
});
