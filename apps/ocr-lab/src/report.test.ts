import type { FixtureLabel } from '@receipts/ocr-eval';
import { describe, expect, test } from 'vitest';
import { reportsByVariant, type LabRunRecord } from './report.ts';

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
