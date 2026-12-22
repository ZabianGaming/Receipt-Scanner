import { textToOcrDocument } from '@receipts/ocr-core';
import { describe, expect, test } from 'vitest';
import { assembleLines } from './lines.ts';

const RECEIPT = [
  'THE HOME DEPOT',
  '2455 PACES FERRY RD',
  'ATLANTA, GA 30339',
  '',
  'HAMMER 12.97',
  'NAILS 4.98',
  'SUBTOTAL 17.95',
  'TAX 1.26',
  'TOTAL 19.21',
  'THANK YOU',
].join('\n');

describe('assembleLines', () => {
  test('assigns header, body, summary and footer regions', () => {
    const regions = assembleLines(textToOcrDocument(RECEIPT)).map((l) => l.region);
    expect(regions).toEqual(['header', 'header', 'header', 'body', 'body', 'summary', 'summary', 'summary', 'footer']);
  });

  test('drops blank lines and indexes the rest contiguously', () => {
    const lines = assembleLines(textToOcrDocument(RECEIPT));
    expect(lines).toHaveLength(9);
    expect(lines.map((l) => l.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  test('normalizes NBSP, em-dash, case and spacing', () => {
    const [line] = assembleLines(textToOcrDocument('  Home Depot —  Store  '));
    expect(line!.normalized).toBe('HOME DEPOT - STORE');
    expect(line!.text).toBe('  Home Depot —  Store  ');
  });

  test('caps the header at 8 lines', () => {
    const text = Array.from({ length: 12 }, (_, i) => `LINE ${i}`).join('\n') + '\nTOTAL 1.00';
    const regions = assembleLines(textToOcrDocument(text)).map((l) => l.region);
    expect(regions.filter((r) => r === 'header')).toHaveLength(8);
  });

  test('without money lines everything after the header is body', () => {
    const regions = assembleLines(textToOcrDocument('A\nB')).map((l) => l.region);
    expect(regions).toEqual(['header', 'header']);
  });
});
