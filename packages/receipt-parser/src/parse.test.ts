import { textToOcrDocument } from '@receipts/ocr-core';
import { describe, expect, test } from 'vitest';
import { parseReceipt } from './parse.ts';

const parse = (text: string) => parseReceipt(textToOcrDocument(text));

describe('parseReceipt', () => {
  test('reads total, subtotal and tax without warnings', () => {
    const r = parse('SHOP\n12/12/2026\nITEM 80.00\nSUBTOTAL 80.00\nTAX 7.52\nTOTAL 87.52\nCASH 100.00\nCHANGE 12.48');
    expect(r.total.value?.minor).toBe(8752);
    expect(r.subtotal.value?.minor).toBe(8000);
    expect(r.tax.value?.minor).toBe(752);
    expect(r.warnings).toEqual([]);
    expect(r.total.confidence).toBe('high');
  });

  test('reads a total that is only called a balance', () => {
    const r = parse('SHOP\nMILK 9.96\nTAX 0.20\n**** BALANCE 10.16\nVISA 10.16\nYEAR TO DATE SAVINGS: $98.10\nTOTAL SAVINGS $1.25');
    expect(r.total.value?.minor).toBe(1016);
    expect(r.total.confidence).not.toBe('low');
    expect(parse('SHOP\nMILK 9.96\nTOTAL 10.16\nBALANCE 0.00').total.value?.minor).toBe(1016);
    expect(parse('SHOP\nMILK 9.96\nTOTAL 10.16\nBALANCE 32.10').total.value?.minor).toBe(1016);
    expect(parse('SHOP\nMILK 9.96\nGIFT CARD BALANCE 32.10').total.value).toBeNull();
  });

  test('falls back to what the card was charged, as a guess to check', () => {
    const { total } = parse('SHOP\nMILK 9.96\nTAX 0.20\n**** BATANCE 10.16\nVISA CARD\nAMT: $10.16\nCHANGE 0.00');
    expect(total.value?.minor).toBe(1016);
    expect(total.confidence).toBe('low');
  });

  test('trusts a card charge as the total when the subtotal and tax add up to it', () => {
    const total = (tax: string) => parse(`SHOP\nMILK 15.98\nSUBTOTAL 15.98\nTAX ${tax}\nTOTAL EET [LE\nVISA 16.94`).total;
    expect(total('0.96')).toMatchObject({ value: { minor: 1694 }, confidence: 'medium' });
    expect(total('0.56').confidence).toBe('low');
  });

  test('prefers a card charge that the subtotal and tax confirm over a misread total', () => {
    const total = (charge: string) => parse(`SHOP\nMILK 15.98\nSUBTOTAL 15.98\nTAX 0.96\nTOTAL 216.94\nVISA ${charge}`);
    expect(total('16.94').total.value?.minor).toBe(1694);
    expect(total('16.94').warnings).not.toContain('total does not equal subtotal + tax');
    expect(total('10.00').total.value?.minor).toBe(21694);
    expect(total('10.00').warnings).toContain('total does not equal subtotal + tax');
  });

  test('doubts a date that is printed twice but read differently', () => {
    const date = (second: string) => parse(`SHOP\nMILK 9.96\nTOTAL 9.96\n12/27/2026 15:41\n${second}`).date;
    expect(date('12/21/2026 15:41').confidence).toBe('low');
    expect(date('12/27/2026 15:41').confidence).not.toBe('low');
    expect(date('RETURN BY 12/28/2026').confidence).not.toBe('low');
    expect(date('01/15/2027').confidence).not.toBe('low');
  });

  test('trusts a clear date wherever it is printed', () => {
    const above = 'SHOP\nBRANCH 12\n1 MAIN ST\nSAMPLE CITY GA 30000\n404-555-0123\nFax 404-555-0124\nwww.shop.com\nSALE\nTran # 1234 ';
    const date = (text: string, sure?: number) => {
      const doc = textToOcrDocument(`${above}${text}\nMILK 9.96\nTOTAL 9.96`);
      if (sure) doc.pages[0]!.lines[8]!.confidence = sure;
      return parseReceipt(doc, { scanDate: { year: 2026, month: 12, day: 20 } }).date;
    };
    expect(date('11/12/26')).toMatchObject({ value: { date: { month: 11, day: 12 } }, confidence: 'medium' });
    expect(date('11/12/26', 0.2).confidence).toBe('low');
    expect(date('11/12/26\nOrder 11/03/26').confidence).toBe('low');
    expect(date('11/12/26\nRETURN BY 02/10/27').confidence).toBe('medium');
  });

  test('doubts a total that is far below the prices', () => {
    const total = (amount: string) => parse(`SHOP\nMILK 9.96\nBREAD 4.00\nCHEESE 12.00\nTAX 1.10\n**** BALANCE ${amount}`).total.confidence;
    expect(total('1.10')).toBe('low');
    expect(total('27.06')).not.toBe('low');
    expect(total('22.06')).not.toBe('low');
  });

  test('takes the store from the thank-you line when the logo was not read', () => {
    expect(parse('~x| i\nLow Prices\nMILK 9.96\nTOTAL 9.96\nTHANK YOU FOR SHOPPING FERNWOOD #474').merchantText.value).toBe('FERNWOOD');
    for (const line of ['THANK YOU FOR SHOPPING WITH US', 'THANK YOU FOR SHOPPING', 'THANK YOU FOR SHOPPING AT YOUR LOCAL STORE']) {
      expect(parse(`SHOP\nMILK 9.96\nTOTAL 9.96\n${line}`).merchantText.value).toBe('SHOP');
    }
  });

  test('keeps a street that is printed without state and ZIP', () => {
    expect(parse('SHOP\n1200 TEST PKWY SAMPLE CITY,\nMILK 9.96').address).toEqual({ street: '1200 TEST PKWY SAMPLE CITY', city: '', state: '', zip: '' });
    expect(parse('SHOP\n12 LARGE EGGS\nMILK 9.96').address).toBeNull();
  });

  test('reads a time printed below the date', () => {
    expect(parse('SHOP\nDate: 12/22/26\nTime: 20:24:46\nTOTAL 5.00').date.value?.time).toEqual({ hour: 20, minute: 24 });
    expect(parse('SHOP\n12/22/26\nOPEN 08:00\nTOTAL 5.00').date.value?.time).toBeNull();
  });

  test('marks negative totals as refunds', () => {
    const r = parse('SHOP\nRETURN ITEM -24.97\nREFUND TOTAL -24.97');
    expect(r.total.value?.minor).toBe(-2497);
    expect(r.kind).toBe('return');
  });

  test('keeps zero totals', () => {
    expect(parse('SHOP\nITEM 0.00\nTOTAL 0.00').total.value?.minor).toBe(0);
  });

  test('leaves a missing total unknown with a warning', () => {
    const r = parse('SHOP\nITEM 5.00\nTHANK YOU');
    expect(r.total.value).toBeNull();
    expect(r.total.confidence).toBe('none');
    expect(r.warnings.join(' ')).toMatch(/total/);
  });

  test('warns when subtotal + tax does not equal total', () => {
    const r = parse('SHOP\nITEM 80.00\nSUBTOTAL 80.00\nTAX 7.52\nTOTAL 90.00');
    expect(r.total.value?.minor).toBe(9000);
    expect(r.warnings).toContain('total does not equal subtotal + tax');
  });

  test('repairs OCR letter/digit confusion in labels and amounts', () => {
    expect(parse('SHOP\nITEM 80.52\nT0TAL 8O.52').total.value?.minor).toBe(8052);
  });

  test.each(['', '§§§ ——', ' \n\n'])('junk input %j yields all-null fields with warnings', (text) => {
    const r = parse(text);
    expect([r.merchantText.value, r.date.value, r.total.value, r.subtotal.value, r.tax.value, r.storeNumber.value]).toEqual(
      [null, null, null, null, null, null],
    );
    expect(r.warnings.length).toBeGreaterThan(0);
  });

  test('takes the merchant text from the header, skipping address and phone lines', () => {
    const r = parse('2455 PACES FERRY RD\n(770) 555-0100\nTHE HOME DEPOT\nITEM 1.00\nTOTAL 1.00');
    expect(r.merchantText.value).toBe('THE HOME DEPOT');
    expect(parse('THE HOME DEPOT\n2455 PACES FERRY RD\n(770) 555-0100\nTOTAL 1.00').merchantText.value).toBe(
      'THE HOME DEPOT',
    );
  });

  test('reads the store number', () => {
    expect(parse('HOME DEPOT\nSTORE #0117\nTOTAL 1.00').storeNumber.value).toBe('0117');
  });

  test('preserves an explicit foreign currency and warns', () => {
    const r = parse('SHOP\nITEM 23.45\nTOTAL CAD 23.45');
    expect(r.total.value).toEqual({ minor: 2345, currency: 'CAD' });
    expect(r.warnings).toContain('currency differs from default');
  });

  test('does not use a date that only appears after the scan date', () => {
    const r = parseReceipt(textToOcrDocument('SHOP\n12/31/2026\nTOTAL 1.00'), {
      scanDate: { year: 2026, month: 12, day: 21 },
    });
    expect(r.date.value).toBeNull();
    expect(r.date.candidates).toHaveLength(1);
  });

  test('records the parser version', () => {
    expect(parse('X').parserVersion).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

test('a mark in front of the subtotal is not a minus sign', () => {
  expect(parseReceipt(textToOcrDocument('SHOP\nBOX 15.98\nSUBTOTAL - 15.98\nTAX 0.96\nTOTAL 16.94')).subtotal.value?.minor).toBe(1598);
});
