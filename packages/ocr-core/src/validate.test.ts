import type { NormalizedOcrDocument } from '@receipts/domain';
import { describe, expect, test } from 'vitest';
import { validateOcrDocument } from './validate.ts';

function doc(): NormalizedOcrDocument {
  return {
    schemaVersion: 1,
    engine: { id: 'x', version: '1' },
    language: 'eng',
    pages: [
      {
        index: 0,
        width: 100,
        height: 200,
        lines: [
          {
            text: 'TOTAL 1.00',
            bbox: { x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.2 },
            confidence: 0.9,
            words: [{ text: 'TOTAL', bbox: { x0: 0.1, y0: 0.1, x1: 0.4, y1: 0.2 }, confidence: 0.95 }],
          },
        ],
      },
    ],
    text: 'TOTAL 1.00',
    durationMs: 5,
    warnings: [],
  };
}

describe('validateOcrDocument', () => {
  test('accepts a minimal valid document', () => {
    expect(validateOcrDocument(doc())).toEqual([]);
  });
  test('rejects out-of-range bboxes', () => {
    const d = doc();
    d.pages[0]!.lines[0]!.bbox = { x0: 0.1, y0: 0.1, x1: 1.2, y1: 0.2 };
    expect(validateOcrDocument(d).join('\n')).toMatch(/bbox/);
  });
  test('rejects unknown schema versions', () => {
    expect(validateOcrDocument({ ...doc(), schemaVersion: 2 }).join('\n')).toMatch(/schemaVersion/);
  });
  test('rejects confidence outside 0..1', () => {
    const d = doc();
    d.pages[0]!.lines[0]!.words[0]!.confidence = 95;
    expect(validateOcrDocument(d).join('\n')).toMatch(/confidence/);
  });
  test('rejects non-objects', () => {
    expect(validateOcrDocument(null).length).toBeGreaterThan(0);
    expect(validateOcrDocument({ schemaVersion: 1 }).join('\n')).toMatch(/pages/);
  });
});
