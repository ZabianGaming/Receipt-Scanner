import { textToOcrDocument } from '@receipts/ocr-core';
import { describe, expect, test } from 'vitest';
import { parseReceipt } from './parse.ts';

const read = (text: string) => parseReceipt(textToOcrDocument(text));
const amounts = (text: string) => {
  const { kind, subtotal, tax, total, warnings } = read(text);
  return { kind, subtotal: subtotal.value?.minor ?? null, tax: tax.value?.minor ?? null, total: total.value?.minor ?? null, warnings };
};

const exchange = (lines: Partial<Record<'returnSubtotal' | 'returnTotal' | 'purchaseTotal' | 'exchangeTotal' | 'item', string>> = {}) => `WOOL SHOP
Sampletown - 770-555-0100
12 Test Rd
Sampletown, Georgia 30000-1234
12/03/2026 05:15 PM
RETURN
ORIG RCPT ID# 1-2345-6789-0123-4567-8
${lines.item ?? '111222333 Wool Hats T $5.00-'}
SUBTOTAL ${lines.returnSubtotal ?? '$5.00-'}
T = GA TAX 8.00000 on $-5.00 $0.40-
${lines.returnTotal ?? 'RETURN TOTAL $5.40-'}
*1111 VISA CREDIT $5.40-
AUTH CODE: 12345D
PURCHASE
APPAREL
111222444 Wool Scarf T $8.00
Regular Price $16.00
SUBTOTAL $8.00
T = GA TAX 8.00000 on $8.00 $0.64
${lines.purchaseTotal ?? 'PURCHASE TOTAL $8.64'}
*1111 VISA CHARGE $5.40
*1111 VISA CHARGE $3.24
${lines.exchangeTotal ?? 'EXCHANGE TOTAL $3.24'}
YOUR TOTAL SAVINGS THIS TRIP:
$8.00`;

describe('exchanges', () => {
  const whole = { kind: 'both', subtotal: 300, tax: 24, total: 324, warnings: [] };

  test('counts what was bought minus what was returned', () => {
    expect(amounts(exchange())).toEqual(whole);
    expect(read(exchange()).total.confidence).toBe('high');
    expect(read(exchange()).items.map(({ text, code, minor }) => [text, code, minor])).toEqual([['Wool Hats', '111222333', -500], ['Wool Scarf', '111222444', 800]]);
  });

  test('puts back lost minus signs', () => {
    const lost = exchange({ returnSubtotal: '$5.00', returnTotal: 'RETURN TOTAL $5.40', item: '111222333 Wool Hats T $5.00' });
    expect(amounts(lost)).toEqual(whole);
    expect(read(lost).items.map((item) => item.minor)).toEqual([-500, 800]);
  });

  test('works with one of the totals missing', () => {
    expect(amounts(exchange({ exchangeTotal: '' }))).toEqual(whole);
    expect(amounts(exchange({ purchaseTotal: '' }))).toEqual(whole);
  });

  test('more returned than bought gives money back', () => {
    const text = 'SHOP\n12/03/2026\nCOAT 50.00-\nSUBTOTAL 50.00-\nTAX 4.00-\nREFUND TOTAL 54.00-\nHAT 10.00\nSUBTOTAL 10.00\nTAX 0.80\nPURCHASE TOTAL 10.80\nEXCHANGE TOTAL 43.20';
    expect(amounts(text)).toEqual({ kind: 'both', subtotal: -4000, tax: -320, total: -4320, warnings: [] });
  });
});

describe('returns', () => {
  const text = (subtotal: string, tax: string, total: string) => `SHOP\n12/03/2026\nRETURN\n111222333 Lamp T $20.00-\n111222444 Rug T $7.00-\nSUBTOTAL ${subtotal}\nT = GA TAX 8.00000 on $-27.00 ${tax}\nTOTAL REFUND ${total}`;
  const whole = { kind: 'return', subtotal: -2700, tax: -216, total: -2916, warnings: [] };

  test.each([['$27.00-', '$2.16-', '$29.16-'], ['$27.00', '$2.16-', '$29.16-'], ['$27.00-', '$2.16', '$29.16-'], ['$27.00', '$2.16', '$29.16-'], ['$27.00-', '$2.16-', '$29.16']])(
    'adds up with subtotal %s, tax %s and total %s', (...lines) => expect(amounts(text(...lines))).toEqual(whole));

  test('the amount that was taxed is not the tax', () => {
    expect(amounts(text('$27.00-', '', '$29.16-'))).toMatchObject({ kind: 'return', tax: null, total: -2916, warnings: [] });
  });

  test('a policy about returns does not make one', () => {
    expect(amounts('SHOP\n12/03/2026\nLAMP 20.00\nTOTAL 20.00\nRETURN POLICY: 30 DAYS\nRETURNS NEED A RECEIPT')).toMatchObject({ kind: 'purchase', total: 2000 });
  });
});

test('adds up several tax rates, and reads a colon as a point', () => {
  const rates = 'SHOP\n12/03/2026\nBIN 35.00\nSYRUP 9.00\nSUBTOTAL $44.00\nT = GA TAX 8.00000 on $35.00 $2.80\nB = GA TAX 4.00000 on $9.00 $0.36\nTOTAL ';
  expect(amounts(`${rates}$47.16`)).toEqual({ kind: 'purchase', subtotal: 4400, tax: 316, total: 4716, warnings: [] });
  // Without a total that confirms it, nothing is added up.
  expect(amounts(`${rates}$50.00`).tax).not.toBe(316);
  // A line with the sum isn't added once more.
  expect(amounts('SHOP\n12/03/2026\nBIN 35.00\nSUBTOTAL 35.00\nTAX 3.00\nTOTAL 38.00\nE 9.00% TAX 1.00\nE 5.00% TAX 2.00\nTOTAL TAX 3.00').tax).toBe(300);
  expect(amounts('SHOP\n12/03/2026\nRETURN\nLamp T $27.00-\nSUBTOTAL $27.00-\nT = GA TAX 8.00000 on $-27.00 $2:16-\nTOTAL REFUND $29.16-')).toEqual({ kind: 'return', subtotal: -2700, tax: -216, total: -2916, warnings: [] });
});

test('an exchange with several tax rates', () => {
  const text = 'SHOP\n12/03/2026\nRETURN\nHat 5.00-\nSUBTOTAL 5.00-\nTAX 0.40-\nRETURN TOTAL 5.40-\nPURCHASE\nBIN 35.00\nSYRUP 9.00\nSUBTOTAL 44.00\nT = GA TAX 8.0 on $35.00 2.80\nB = GA TAX 4.0 on $9.00 0.36\nPURCHASE TOTAL 47.16\nEXCHANGE TOTAL 41.76';
  expect(amounts(text)).toEqual({ kind: 'both', subtotal: 3900, tax: 276, total: 4176, warnings: [] });
});
