import type { MerchantRecord } from '@receipts/merchant-profiles';
import { describe, expect, test } from 'vitest';
import { parseLabels, type FixtureLabel } from './labels.ts';
import { scoreRuns, type RunOutcome } from './score.ts';

const MERCHANTS: MerchantRecord[] = [
  { key: 'home-depot', canonicalName: 'Home Depot', aliases: [], domains: [] },
  { key: 'publix', canonicalName: 'Publix', aliases: [], domains: [] },
];

const label = (file: string, over: Partial<FixtureLabel> = {}): FixtureLabel => ({
  file,
  merchantKey: 'home-depot',
  date: '2026-12-12',
  totalMinor: 8752,
  currency: 'USD',
  tags: [],
  ...over,
});

const run = (file: string, over: Partial<RunOutcome> = {}): RunOutcome => ({
  file,
  merchantKey: 'home-depot',
  date: '2026-12-12',
  totalMinor: 8752,
  ocrText: 'THE HOME DEPOT\n12/12/2026\nTOTAL 87.52',
  timings: { ocrMs: 100 },
  ...over,
});

describe('scoreRuns', () => {
  test('attributes failures to stages', () => {
    const report = scoreRuns(
      [label('a.png', { tags: ['clean'] }), label('b.png'), label('c.png', { tags: ['clean'] })],
      [
        run('a.png'),
        run('b.png', { totalMinor: 1, ocrText: 'THE HOME DEPOT\n12/12/2026\nTOTAL 8?.5?' }),
        run('c.png', { merchantKey: null, date: null, totalMinor: null, ocrText: '', error: { stage: 'decode', message: 'x' } }),
      ],
      MERCHANTS,
    );
    expect(report.n).toBe(3);
    expect(report.total.correct).toBe(1);
    expect(report.failuresByStage.ocr).toBe(1);
    expect(report.failuresByStage.decode).toBe(1);
    expect(report.allThree.rate).toBeCloseTo(1 / 3);
    expect(report.byTag.clean).toEqual({ n: 2, allThree: { correct: 1, total: 2, rate: 0.5 } });
  });

  test('blames the parser when the expected total is in the OCR text', () => {
    const report = scoreRuns([label('a.png')], [run('a.png', { totalMinor: 1 })], MERCHANTS);
    expect(report.failuresByStage.parser).toBe(1);
  });

  test('blames the profile when the merchant name was read but not matched', () => {
    const report = scoreRuns([label('a.png')], [run('a.png', { merchantKey: null })], MERCHANTS);
    expect(report.failuresByStage.profile).toBe(1);
  });

  test('blames OCR when the merchant name is absent from the text', () => {
    const report = scoreRuns([label('a.png')], [run('a.png', { merchantKey: null, ocrText: 'H0ME DE\nTOTAL 87.52' })], MERCHANTS);
    expect(report.failuresByStage.ocr).toBe(1);
  });

  test('an expected null is correct only when the run is also null', () => {
    const r1 = scoreRuns([label('a.png', { totalMinor: null })], [run('a.png', { totalMinor: null })], MERCHANTS);
    expect(r1.total.correct).toBe(1);
    const r2 = scoreRuns([label('a.png', { totalMinor: null })], [run('a.png')], MERCHANTS);
    expect(r2.total.correct).toBe(0);
  });

  test('computes nearest-rank timing percentiles', () => {
    const labels = Array.from({ length: 10 }, (_, i) => label(`${i}.png`));
    const runs = labels.map((l, i) => run(l.file, { timings: { ocrMs: (i + 1) * 10 } }));
    expect(scoreRuns(labels, runs, MERCHANTS).timings.ocrMs).toEqual({ p50: 50, p90: 90, max: 100 });
  });

  test('ignores labels without a run', () => {
    expect(scoreRuns([label('a.png'), label('missing.png')], [run('a.png')], MERCHANTS).n).toBe(1);
  });
});

describe('parseLabels', () => {
  test('accepts valid labels', () => {
    expect(parseLabels([label('a.png')])).toHaveLength(1);
  });
  test('names the bad entry', () => {
    expect(() => parseLabels([{ file: 1 }])).toThrow(/index 0/);
    expect(() => parseLabels([label('a.png', { date: '12/12/2026' })])).toThrow(/index 0/);
  });
  test('requires an array', () => {
    expect(() => parseLabels({})).toThrow(/array/);
  });
});
