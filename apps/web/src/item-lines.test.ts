import type { OcrLine, OcrPage } from '@receipts/domain';
import { expect, test } from 'vitest';
import { checkItems } from './item-lines.ts';

const receipt = (...texts: string[]): OcrPage => ({
  index: 0, width: 100, height: 300,
  lines: texts.map((text, i): OcrLine => ({ text, confidence: 0.9, words: [], bbox: { x0: 0.1, x1: 0.9, y0: i / 20, y1: i / 20 + 0.03 } })),
});

/** Reads the lines again with some of them changed, and says which were asked for. */
async function check(page: OcrPage, better: Record<number, string>) {
  const asked: number[] = [];
  const { lines } = await checkItems(page, async (top, bottom) => {
    const i = Math.round(((top + bottom) / 2 - 0.015) * 20);
    asked.push(i);
    return [{ ...page.lines[i]!, text: better[i] ?? page.lines[i]!.text }];
  });
  return { asked, texts: lines.map((line) => line.text) };
}

test('nothing is read again when the prices add up, or nothing says what they should add up to', async () => {
  expect((await check(receipt('SHOP', 'EGGS 2.00', 'SODA 1.00', 'TOTAL 3.00'), {})).asked).toEqual([]);
  expect((await check(receipt('SHOP', 'EGGS 2.00', 'SODA 1.00'), {})).asked).toEqual([]);
});

test('missing prices are read on their own', async () => {
  const { texts } = await check(receipt('SHOP', 'EGGS 2.0 A', 'SODA 1.0 A', 'TOTAL 3.05'), { 1: 'EGGS 2.05 A', 2: 'SODA 1.00 A' });
  expect(texts.slice(1, 3)).toEqual(['EGGS 2.05 A', 'SODA 1.00 A']);
});

test('another price is only used when it makes the sum right', async () => {
  const page = receipt('SHOP', 'EGGS 2.00', 'SODA 7.00', 'TOTAL 3.00');
  expect((await check(page, { 1: 'EGGS 8.00', 2: 'SODA 1.00' })).texts.slice(1, 3)).toEqual(['EGGS 2.00', 'SODA 1.00']);
  expect((await check(page, { 1: 'EGGS 8.00' })).texts[1]).toBe('EGGS 2.00');
});

test('a line whose price was not recognized becomes an item', async () => {
  const { texts } = await check(receipt('SHOP', 'EGGS 2.00 A', 'SODA 1199 A', 'TOTAL 13.99'), { 2: 'SODA 11.99 A' });
  expect(texts[2]).toBe('SODA 11.99 A');
});
