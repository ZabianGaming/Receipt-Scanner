import type { NormalizedOcrDocument } from '@receipts/domain';
import { describe, expect, test } from 'vitest';
import { addHeader, joinPages, joinStrips } from './join.ts';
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

describe('addHeader', () => {
  const sure = (doc: NormalizedOcrDocument, confidence: number) => ({ ...doc, pages: doc.pages.map((p) => ({ ...p, lines: p.lines.map((line) => ({ ...line, confidence })) })) });
  /** A page of 100 px whose top half was read again. */
  const page = { ...sure(strip([['zz|', 10], ['x ;', 14]]), 0.2).pages[0]! };
  page.lines = [...page.lines, ...sure(strip([['STORE #1', 30], ['TOTAL 5.00', 80]]), 0.9).pages[0]!.lines];
  const texts = (header: NormalizedOcrDocument) => addHeader(page, header, 50).lines.map((line) => line.text);

  test('puts a logo in place of what was misread there', () => {
    const added = addHeader(page, sure(strip([['fernwood', 24], ['ST0RE #1', 60]]), 0.9), 50);
    expect(added.lines.map((line) => line.text)).toEqual(['zz|', 'fernwood', 'STORE #1', 'TOTAL 5.00']);
    expect(added.lines.find((line) => line.text === 'fernwood')!.bbox!.y0).toBeCloseTo(0.11, 5);
  });

  test('a word that touches the logo does not hide it', () => {
    const line = page.lines[2]!;
    const [box, word] = [line.bbox!, line.words[0]!];
    // "246 Main St" with a first word that reaches up into the logo.
    const tall = { ...line, text: '246 Main St', bbox: { ...box, y0: 0.05 }, words: [{ ...word, bbox: { ...box, y0: 0.05 } }, word, word] };
    const below = { ...page, lines: [tall, page.lines[3]!] };
    const added = addHeader(below, sure(strip([['fernwood', 24]]), 0.9), 50);
    expect(added.lines.map((l) => l.text)).toEqual(['fernwood', '246 Main St', 'TOTAL 5.00']);
  });

  test('ignores doubtful and very short text', () => {
    expect(texts(sure(strip([['fernwood', 24]]), 0.5))).toEqual(page.lines.map((line) => line.text));
    expect(texts(sure(strip([['i.', 24]]), 0.95))).toEqual(page.lines.map((line) => line.text));
  });
});
