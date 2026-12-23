import type { FixtureLabel } from '@receipts/ocr-eval';
import { describe, expect, test } from 'vitest';
import type { NormalizedOcrDocument } from '@receipts/domain';
import {
  archiveSummary,
  medianCharWidth,
  readability,
  reportsByVariant,
  resolutionSummary,
  textAgreement,
  type ArchiveRun,
  type LabRunRecord,
} from './report.ts';

const label: FixtureLabel = { file: 'a.png', merchantKey: 'shell', date: '2026-12-10', totalMinor: 3535, currency: 'USD', tags: [] };

function record(variant: LabRunRecord['variant'], totalMinor: number | null): LabRunRecord {
  return {
    file: 'a.png',
    merchantKey: 'shell',
    date: '2026-12-10',
    totalMinor,
    ocrText: 'SHELL\nTOTAL 35.35',
    timings: { totalMs: 10 },
    sha256: 'x',
    bytes: 1,
    mime: 'image/png',
    decoded: { width: 1, height: 1 },
    variant,
    recognition: null,
    ocr: null,
  };
}

describe('reportsByVariant', () => {
  test('scores each preprocessing variant separately', () => {
    const reports = reportsByVariant([record('gray', 3535), record('otsu', null)], [label], []);
    expect(Object.keys(reports).sort()).toEqual(['gray', 'otsu']);
    expect(reports.gray!.total.correct).toBe(1);
    expect(reports.otsu!.total.correct).toBe(0);
    expect(reports.otsu!.n).toBe(1);
  });
  test('returns no reports without labels', () => {
    expect(reportsByVariant([record('gray', 1)], [], [])).toEqual({ gray: expect.objectContaining({ n: 0 }) });
  });
});

function archive(over: Partial<ArchiveRun> = {}): ArchiveRun {
  return {
    bytes: 250_000,
    width: 1100,
    height: 3000,
    cropped: true,
    capped: false,
    cropConfidence: 0.8,
    merchantKey: 'shell',
    date: '2026-12-10',
    totalMinor: 3535,
    ocrText: 'SHELL\nTOTAL 35.35',
    timings: { archiveMs: 5, ocrMs: 20 },
    ...over,
  };
}

const withArchive = (r: LabRunRecord, a: ArchiveRun | null, bytes = 2_000_000): LabRunRecord => ({ ...r, bytes, archive: a });

describe('archive copy comparison', () => {
  test('scores the archive copy as its own report next to the original', () => {
    const reports = reportsByVariant([withArchive(record('gray', 3535), archive({ totalMinor: null }))], [label], []);
    expect(Object.keys(reports).sort()).toEqual(['gray', 'gray · archive copy']);
    expect(reports.gray!.total.correct).toBe(1);
    expect(reports['gray · archive copy']!.total.correct).toBe(0);
  });

  test('summarizes sizes, crops and field agreement with the original read', () => {
    const s = archiveSummary([
      withArchive(record('gray', 3535), archive(), 2_000_000),
      withArchive(record('gray', 3535), archive({ bytes: 500_000, cropped: false, totalMinor: 999 }), 4_000_000),
      withArchive(record('gray', 3535), null),
    ]);
    expect(s).toMatchObject({
      n: 2,
      originalBytes: 6_000_000,
      archiveBytes: 750_000,
      cropped: 1,
      capped: 0,
      sameFields: 1,
      errors: 0,
    });
    expect(s.ratio).toBeCloseTo(0.125);
  });

  test('textAgreement is 1 for identical text and falls with edits', () => {
    expect(textAgreement('TOTAL 35.35', 'TOTAL 35.35')).toBe(1);
    expect(textAgreement('TOTAL 35.35', 'T0TAL 35.36')).toBeCloseTo(1 - 2 / 11);
    expect(textAgreement('', '')).toBe(1);
    expect(textAgreement('abc', '')).toBe(0);
  });
});

/** One-page OCR document whose words span the given fractions of a 1000 px wide page. */
function doc(words: [string, number][], width = 1000): NormalizedOcrDocument {
  return {
    schemaVersion: 1,
    engine: { id: 't', version: '1' },
    language: 'eng',
    text: words.map(([t]) => t).join(' '),
    durationMs: 0,
    warnings: [],
    pages: [
      {
        index: 0,
        width,
        height: 2000,
        lines: [{ text: '', words: words.map(([text, frac]) => ({ text, bbox: { x0: 0.1, y0: 0, x1: 0.1 + frac, y1: 0.01 } })) }],
      },
    ],
  };
}

describe('character size', () => {
  test('median character width in page pixels, from words of 3+ characters', () => {
    // TOTAL: 0.1 × 1000 / 5 = 20 px; SUBTOTAL: 0.16 × 1000 / 8 = 20 px; CASH: 0.1 × 1000 / 4 = 25 px.
    expect(medianCharWidth(doc([['TOTAL', 0.1], ['SUBTOTAL', 0.16], ['CASH', 0.1], ['$', 0.5]]))).toBe(20);
  });

  test('null when no word has a box', () => {
    expect(medianCharWidth(doc([]))).toBeNull();
  });

  test('readability bands', () => {
    expect(readability(null)).toBe('unknown');
    expect(readability(8)).toBe('too small');
    expect(readability(12)).toBe('marginal');
    expect(readability(20)).toBe('ok');
  });

  test('summarizes capture and archive character sizes', () => {
    const r = (capture: number | null, archived: number | null): LabRunRecord => ({
      ...record('gray', 1),
      charPx: { ocr: capture, capture },
      archive: archived === null ? null : archive({ charPx: archived }),
    });
    expect(resolutionSummary([r(8, 7), r(12, 11), r(30, 22), r(null, null)])).toEqual({
      n: 3,
      capture: { 'too small': 1, marginal: 1, ok: 1, median: 12 },
      archive: { 'too small': 1, marginal: 1, ok: 1, median: 11 },
    });
  });
});
