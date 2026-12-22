import { expect, test } from 'vitest';
import { textToOcrDocument } from './text-doc.ts';
import { validateOcrDocument } from './validate.ts';

test('textToOcrDocument builds one valid page with a line per text line', () => {
  const doc = textToOcrDocument('A\nB\r\nC');
  expect(validateOcrDocument(doc)).toEqual([]);
  expect(doc.pages).toHaveLength(1);
  expect(doc.pages[0]!.lines.map((l) => l.text)).toEqual(['A', 'B', 'C']);
  expect(doc.pages[0]!.lines[0]!.words.map((w) => w.text)).toEqual(['A']);
  expect(doc.engine.id).toBe('text');
  expect(doc.durationMs).toBe(0);
});

test('textToOcrDocument handles empty text', () => {
  expect(textToOcrDocument('').pages[0]!.lines).toEqual([]);
});
