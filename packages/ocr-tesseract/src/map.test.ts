import { validateOcrDocument } from '@receipts/ocr-core';
import { describe, expect, test } from 'vitest';
import raw from '../test/raw-stub.json' with { type: 'json' };
import { mapTesseractPage } from './map.ts';

describe('mapTesseractPage', () => {
  const page = mapTesseractPage(raw, 0, { width: 400, height: 1000 });

  test('flattens blocks and paragraphs into ordered lines', () => {
    expect(page.lines.map((l) => l.text)).toEqual(['THE HOME DEPOT', 'TOTAL 87.52']);
    expect(page.lines[0]!.words.map((w) => w.text)).toEqual(['THE', 'HOME', 'DEPOT']);
  });

  test('normalizes boxes to 0..1 and confidence to 0..1', () => {
    expect(page.lines[0]!.bbox).toEqual({ x0: 0.05, y0: 0.01, x1: 0.95, y1: 0.04 });
    expect(page.lines[0]!.confidence).toBeCloseTo(0.93);
    expect(page.lines[1]!.words[1]!.bbox!.x1).toBe(1);
  });

  test('produces a valid page inside a document', () => {
    const doc = { schemaVersion: 1, engine: { id: 't', version: '1' }, language: 'eng', pages: [page], text: '', durationMs: 0, warnings: [] };
    expect(validateOcrDocument(doc)).toEqual([]);
  });

  test('handles a page without blocks', () => {
    expect(mapTesseractPage({ text: '', blocks: null }, 2, { width: 10, height: 10 })).toEqual({
      index: 2,
      width: 10,
      height: 10,
      lines: [],
    });
  });
});
