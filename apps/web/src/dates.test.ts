import type { OcrLine, OcrPage } from '@receipts/domain';
import { expect, test } from 'vitest';
import { checkDates } from './dates.ts';
import type { ReadPart } from './reread.ts';

const line = (text: string, y: number, confidence = 0.9): OcrLine => ({ text, confidence, words: [], bbox: { x0: 0.1, x1: 0.9, y0: y, y1: y + 0.02 } });
const page = (...lines: OcrLine[]): OcrPage => ({ index: 0, width: 100, height: 300, lines });

/** Gives the next prepared text for the line at a height, and counts how often it was asked. */
function reader(answers: Record<string, string[]>) {
  const asked: number[] = [];
  const read: ReadPart = async (top, bottom, attempt) => {
    const y = Math.round(((top + bottom) / 2 - 0.01) * 100) / 100;
    asked.push(y);
    const text = answers[y]?.[attempt];
    return text ? [line(text, y)] : [];
  };
  return { read, asked };
}
const texts = async (from: OcrPage, read: ReadPart) => (await checkDates(from, read)).lines.map(({ text }) => text);

test('a date that is confirmed is left as it was', async () => {
  const { read, asked } = reader({ 0.5: ['12/27/2026 15:41 x'] });
  expect(await texts(page(line('SHOP', 0.1), line('12/27/2026 15:41', 0.5)), read)).toEqual(['SHOP', '12/27/2026 15:41']);
  expect(asked).toEqual([0.5]);
});

test('two readings outvote a misread digit', async () => {
  const { read, asked } = reader({ 0.5: ['12/27/2026 15:41', '12/27/2026 15:41'] });
  expect(await texts(page(line('12/21/2026 15:41', 0.5, 0.95)), read)).toEqual(['12/27/2026 15:41']);
  expect(asked).toHaveLength(2);
});

test('a garbled date beside a time is read', async () => {
  const { read } = reader({ 0.5: ['12/27/2026 15:41', '12/27/2026 15:41'] });
  expect(await texts(page(line('\\PZPA 15:41', 0.5)), read)).toEqual(['12/27/2026 15:41']);
});

test('a date is kept when it cannot be read again', async () => {
  expect(await texts(page(line('12/27/2026', 0.5)), reader({}).read)).toEqual(['12/27/2026']);
});

test('a time does not take the date from the line above it', async () => {
  const read: ReadPart = async () => [line('12/27/2026', 0.475), line('15:41', 0.5)];
  expect(await texts(page(line('12/27/2026', 0.475), line('15:41', 0.5)), read)).toEqual(['12/27/2026', '15:41']);
});

test('without a date, unclear lines are tried', async () => {
  const { read, asked } = reader({ 0.95: ['H1 12/27/2026', 'H1 12/27/2026'] });
  expect(await texts(page(line('SHOP', 0.1), line('i a', 0.4, 0.3), line('Wi. i ai', 0.95, 0.3)), read)).toEqual(['SHOP', 'i a', 'H1 12/27/2026']);
  expect(asked).not.toContain(0.1);
});

test('one date is compared with an unclear line, which cannot bring in an unrelated date', async () => {
  const found = page(line('12/21/2026 15:41', 0.5), line('Wi. i ai', 0.95, 0.3));
  const same = '12/21/2026 15:41';
  expect(await texts(found, reader({ 0.5: [same], 0.95: ['H1 12/27/2026', 'H1 12/27/2026'] }).read)).toEqual([same, 'H1 12/27/2026']);
  expect(await texts(found, reader({ 0.5: [same], 0.95: ['12/31/2027', '12/31/2027'] }).read)).toEqual([same, 'Wi. i ai']);
});
