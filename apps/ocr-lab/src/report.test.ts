import type { FixtureLabel } from '@receipts/ocr-eval';
import { describe, expect, test } from 'vitest';
import { archiveSummary, reportsByVariant, textAgreement, type ArchiveRun, type LabRunRecord } from './report.ts';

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
