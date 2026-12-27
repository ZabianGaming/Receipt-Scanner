import type { NormalizedOcrDocument } from '@receipts/domain';
import { describe, expect, test } from 'vitest';
import { joinPages, joinStrips } from './join.ts';
import { validateOcrDocument } from './validate.ts';

/** A strip document with lines centered at the given pixels of a 100 px tall strip. */
function strip(lines: [string, number][]): NormalizedOcrDocument {
  return {
    schemaVersion: 1, engine: { id: 'test', version: '1' }, language: 'eng', text: '', durationMs: 5, warnings: ['low OCR confidence'],
    pages: [{
      index: 0, width: 50, height: 100,
      lines: lines.map(([text, y]) => {
        const bbox = { x0: 0.1, x1: 0.9, y0: (y - 2) / 100, y1: (y + 2) / 100 };
        return { text, bbox, words: [{ text, bbox }] };
      }),
    }],
  };
}

describe('joinStrips', () => {
  // Strips cover 0-100 and 80-180, so the cut is at 90.
  const page = joinStrips([
    { doc: strip([['A', 10], ['B', 85], ['C half', 97]]), y: 0, height: 100 },
    { doc: strip([['B half', 3], ['C', 17], ['D', 90]]), y: 80, height: 100 },
  ], 50, 180, 0);

  test('keeps each overlapping line once, from the strip that holds it whole', () => {
    expect(page.lines.map((l) => l.text)).toEqual(['A', 'B', 'C', 'D']);
  });

  test('positions refer to the whole page', () => {
    expect(page.lines[3]!.bbox!.y0).toBeCloseTo(168 / 180, 5);
    expect(page.lines[3]!.words[0]!.bbox).toEqual(page.lines[3]!.bbox);
    expect([page.width, page.height]).toEqual([50, 180]);
  });

  test('a page in one piece is unchanged', () => {
    const doc = strip([['A', 10], ['B', 99]]);
    expect(joinStrips([{ doc, y: 0, height: 100 }], 50, 100, 0)).toEqual(doc.pages[0]);
  });
});

test('joinPages makes one valid document', () => {
  const docs = [strip([['A', 10]]), strip([['B', 10]])];
  const joined = joinPages(docs.flatMap((d) => d.pages), docs);
  expect(joined).toMatchObject({ text: 'A\nB', durationMs: 10, warnings: ['low OCR confidence'], pages: [{ index: 0 }, { index: 1 }] });
  expect(validateOcrDocument(joined)).toEqual([]);
  expect(validateOcrDocument(joinPages([], []))).toEqual([]);
});
