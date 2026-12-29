import { textToOcrDocument } from '@receipts/ocr-core';
import { describe, expect, test } from 'vitest';
import { findDateCandidates } from './dates.ts';
import { assembleLines } from './lines.ts';
import { parseReceipt } from './parse.ts';
import { DEFAULT_DATE_RULES } from './rules.ts';

const parse = (text: string) => parseReceipt(textToOcrDocument(text));

describe('final review fixes', () => {
  test.each([
    ['TOTAL DISCOUNT 5.00'],
    ['TOTAL COUPONS 2.00'],
    ['GIFT CARD 87.52\nBALANCE DUE 0.00'],
  ])('a later %j line does not replace the real total', (after) => {
    expect(parse(`SHOP\nITEM 80.00\nSUBTOTAL 80.00\nTAX 7.52\nTOTAL 87.52\n${after}`).total.value?.minor).toBe(8752);
  });

  test('SUB-TOTAL is never a total candidate', () => {
    const r = parse('SHOP\nITEM 80.00\nSUB-TOTAL 80.00\nTAX 7.52\nT#T#I 87.52');
    expect(r.total.candidates).toEqual([]);
    expect(r.subtotal.value?.minor).toBe(8000);
  });

  test.each(['TOTAL INCL TAX 87.52', 'TOTAL AFTER TAX 87.52'])('%s is the total, not the tax', (line) => {
    const r = parse(`SHOP\nITEM 80.00\n${line}`);
    expect(r.total.value?.minor).toBe(8752);
    expect(r.tax.value).toBeNull();
  });

  test('percentages are not amounts', () => {
    const r = parse('SHOP\nITEM 100.00\nSALES TAX 7.00%\n7.00\nTOTAL 107.00');
    expect(r.tax.value?.minor).toBe(700);
    expect(parse('SHOP\nITEM 1.00\nTAX 7.00 %\nTOTAL 1.07').tax.value).toBeNull();
  });

  test('CAD inside a word does not change the currency', () => {
    const r = parse('PUBLIX\nCADBURY EGG 1.99\nTOTAL 1.99');
    expect(r.total.value).toEqual({ minor: 199, currency: 'USD' });
    expect(r.warnings).not.toContain('currency differs from default');
  });

  test('a currency marker on a line without an amount is ignored', () => {
    expect(parse('SHOP\nWE ACCEPT CAD AT PAR\nITEM 1.99\nTOTAL 1.99').total.value?.currency).toBe('USD');
  });

  test('product words starting with a month abbreviation are not dates', () => {
    const lines = assembleLines(textToOcrDocument('SHOP\nMAYO 2 24 3.99\nMAYONNAISE 1 25 4.99\nMARINARA 3 26 2.49'));
    expect(findDateCandidates(lines, DEFAULT_DATE_RULES)).toEqual([]);
  });

  test('a date printed after SERVED BY is still used', () => {
    const r = parse('CAFE\nSERVED BY: ANNA 12/12/26\nLATTE 4.50\nTOTAL 4.50');
    expect(r.date.value?.date).toEqual({ year: 2026, month: 12, day: 12 });
  });
});

describe('names, taxes and fuel on real layouts', () => {
  const read = (text: string) => parseReceipt(textToOcrDocument(text));

  test.each(['Welcome To', 'elcome', 'elcome To', 'NELCOME T0'])('a greeting such as "%s" is not the name', (greeting) => {
    expect(read(`${greeting}\nPine Street Fuel 12\n45 Test Hwy\n12/04/2026\nTOTAL 5.00`).merchantText.value).toBe('Pine Street Fuel 12');
  });
  test('a name on the same line as its greeting', () => {
    expect(read('Welcome to Pine Diner\n12/04/2026\nTOTAL 5.00').merchantText.value).toBe('Pine Diner');
  });

  test('neither a city nor illegible text is the name', () => {
    const doc = textToOcrDocument('QER, 7. LA. Tem\nSampletown, Georgia 30000-1234\n12/04/2026\nTOTAL 5.00');
    doc.pages[0]!.lines[0]!.confidence = 0.1;
    const parsed = parseReceipt(doc);
    expect(parsed.merchantText.value).toBeNull();
    expect(parsed.address).toMatchObject({ city: 'Sampletown', state: 'GA', zip: '30000' });
  });

  test('neither is the number or heading of a receipt', () => {
    expect(read('RETURN\nORIG RCPT ID# 1-2345-6789\n(DUPLICATE RECEIPT)\nPINE SHOP\nTOTAL 5.00').merchantText.value).toBe('PINE SHOP');
  });

  const tax = (total: string) => read(`SHOP\n12/03/26\nCARDS 50.00\nSubtotal 50.00\nGEORGIA 9% 4.50\nTotal ${total}\nAMEX CREDIT USD$54.50`);
  test('a tax line without the word tax', () => {
    expect(tax('54.50').tax.value?.minor).toBe(450);
    expect(tax('5l.5A').total.value?.minor).toBe(5450);
    expect(read('SHOP\nCARDS 50.00\nSubtotal 50.00\nMEMBERS SAVE 9% 4.50\nTotal 50.00').tax.value).toBeNull();
  });

  const pump = (gallons: string, amount: string) => read(`Pine Fuel\n12/04/2026\nPUMP No. 09\nGallon ${gallons}\nPRICE/G 811713\nTOTAL FUEL ${amount}\nTOTAL SALE ${amount}`);
  test('an unreadable price per gallon is worked out', () => {
    expect(pump('12.345', '$35.79').fuel).toEqual({ gallonsMilli: 12_345, priceMilli: 2899, minor: 3579 });
    expect(pump('12.345', '$35.79').items).toEqual([]);
  });
  test('but not from misread or too few gallons', () => {
    expect(pump('12.545', '$35.79').fuel).toBeNull();
    expect(pump('1.500', '$4.35').fuel).toBeNull();
  });

  test.each([['2:50 PM', 14], ['2:50 PH', 14], ['2:50 AN', 2], ['2:50 PHONE', 2]])('the time %s', (time, hour) => {
    expect(read(`SHOP\nDate: 12/03/26 Time: ${time}\nTOTAL 5.00`).date.value?.time?.hour).toBe(hour);
  });
});

describe('a total that is hard to read', () => {
  const read = (text: string, scanDate?: { year: number; month: number; day: number }) => parseReceipt(textToOcrDocument(text), scanDate ? { scanDate } : {});
  const shop = (total: string, after = '') => read(`PINE SHOP\n12/04/2026\nCARDS 200.10\nSUBTOTAL 200.10\nTAX 12.25\n${total}\n${after}`).total;

  test.each(['TOTFIL', 'TOTAI', 'T0TRL', 'TOTL'])('the faded label "%s"', (label) => {
    expect(shop(`**** ${label} 212.35`)).toMatchObject({ value: { minor: 21235 }, confidence: 'high' });
  });
  test('is the subtotal plus tax when that is printed elsewhere', () => {
    expect(shop('smudge', 'Vlse 212.35')).toMatchObject({ value: { minor: 21235 }, confidence: 'medium' });
    expect(shop('TOTAL 12.35', 'Vlse 212.35')).toMatchObject({ value: { minor: 21235 }, confidence: 'medium' });
  });
  test('is marked to check when nothing confirms it', () => {
    expect(shop('smudge')).toMatchObject({ value: { minor: 21235 }, confidence: 'low' });
  });
  test('is kept when it is another amount, such as one with a tip', () => {
    expect(shop('TOTAL 240.00', 'BEFORE TIP 212.35').value?.minor).toBe(24000);
    expect(read('PINE SHOP\nSUBTOTAL 200.10\nsmudge').total.value).toBeNull();
  });

  test('one misread digit is corrected by the card charge', () => {
    const charged = (total: string, charges: string) => read(`PINE SHOP\nCARDS 212.35\nTOTAL ${total}\n${charges}`).total.value?.minor;
    expect(charged('212.85', 'AMOUNT: $212.35\nVISA 212.35')).toBe(21235);
    expect(charged('212.85', 'VISA 212.35')).toBe(21285);
    expect(charged('262.35', 'AMOUNT: $200.00\nVISA 200.00')).toBe(26235);
  });
  test('a subtotal below a pen line', () => {
    expect(read('PINE SHOP\nSUBTOFAL 200.10\nTAX 12.25\nTOTAL 212.35').subtotal.value?.minor).toBe(20010);
  });

  test('a date from long ago gives way to a likely one, or is marked to check', () => {
    const today = { year: 2026, month: 12, day: 20 };
    expect(read('PINE SHOP\nTOTAL 5.00\n12/05/2000 11:35\n12/04/2026 11:35', today).date).toMatchObject({ value: { date: { year: 2026 } } });
    expect(read('PINE SHOP\nTOTAL 5.00\n12/05/2000 11:35', today).date).toMatchObject({ value: { date: { year: 2000 } }, confidence: 'low' });
  });
});
