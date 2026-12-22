import { compactMerchantText, normalizeMerchantText, type MerchantRecord } from '@receipts/merchant-profiles';
import { containsPhrase } from '@receipts/receipt-parser';
import type { FixtureLabel } from './labels.ts';

export type Stage = 'decode' | 'preprocess' | 'ocr' | 'parser' | 'profile';
export const STAGES: Stage[] = ['decode', 'preprocess', 'ocr', 'parser', 'profile'];

export interface RunOutcome {
  file: string;
  merchantKey: string | null;
  date: string | null;
  totalMinor: number | null;
  ocrText: string;
  error?: { stage: Stage; message: string };
  timings: Record<string, number>;
}

export interface Rate {
  correct: number;
  total: number;
  rate: number;
}

export interface AccuracyReport {
  n: number;
  merchant: Rate;
  date: Rate;
  total: Rate;
  allThree: Rate;
  failuresByStage: Record<Stage, number>;
  timings: Record<string, { p50: number; p90: number; max: number }>;
  byTag: Record<string, { n: number; allThree: Rate }>;
}

const rate = (correct: number, total: number): Rate => ({ correct, total, rate: total ? correct / total : 0 });

function nearestRank(sorted: number[], p: number): number {
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

function amountText(minor: number): string[] {
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return [`${whole}.${frac}`, `${whole},${frac}`];
}

function dateReadable(iso: string, ocrText: string): boolean {
  const [y, m, d] = iso.split('-');
  const mm = `0?${Number(m)}`;
  const dd = `0?${Number(d)}`;
  const yy = `(?:${y}|${y!.slice(2)})`;
  const sep = '[/.-]';
  return [
    `${mm}${sep}${dd}${sep}${yy}`,
    `${dd}${sep}${mm}${sep}${yy}`,
    `${y}${sep}${m}${sep}${d}`,
  ].some((p) => new RegExp(`(?<!\\d)${p}(?!\\d)`).test(ocrText));
}

function merchantReadable(key: string, merchants: MerchantRecord[], ocrText: string): boolean {
  const m = merchants.find((x) => x.key === key);
  if (!m) return false;
  const terms = [m.canonicalName, ...m.aliases, ...m.domains].map(normalizeMerchantText).filter(Boolean);
  return ocrText.split(/\r?\n/).some((line) => {
    const norm = normalizeMerchantText(line);
    const words = norm.split(' ');
    return terms.some((t) => containsPhrase(norm, t) || words.includes(compactMerchantText(t)));
  });
}

/** Scores runs against ground truth and attributes each failing run to pipeline stages. */
export function scoreRuns(labels: FixtureLabel[], runs: RunOutcome[], merchants: MerchantRecord[]): AccuracyReport {
  const byFile = new Map(runs.map((r) => [r.file, r]));
  const pairs = labels.flatMap((l) => {
    const r = byFile.get(l.file);
    return r ? [{ l, r }] : [];
  });

  const failuresByStage = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<Stage, number>;
  const counts = { merchant: 0, date: 0, total: 0, all: 0 };
  const tagCounts = new Map<string, { n: number; ok: number }>();

  for (const { l, r } of pairs) {
    const ok = {
      merchant: r.merchantKey === l.merchantKey,
      date: r.date === l.date,
      total: r.totalMinor === l.totalMinor,
    };
    counts.merchant += Number(ok.merchant);
    counts.date += Number(ok.date);
    counts.total += Number(ok.total);
    const all = ok.merchant && ok.date && ok.total;
    counts.all += Number(all);
    for (const tag of l.tags) {
      const t = tagCounts.get(tag) ?? { n: 0, ok: 0 };
      t.n += 1;
      t.ok += Number(all);
      tagCounts.set(tag, t);
    }
    if (all) continue;

    const stages = new Set<Stage>();
    if (r.error) {
      stages.add(r.error.stage);
    } else {
      if (!ok.total) {
        const readable = l.totalMinor !== null && amountText(l.totalMinor).some((a) => r.ocrText.includes(a));
        stages.add(l.totalMinor === null || readable ? 'parser' : 'ocr');
      }
      if (!ok.date) stages.add(l.date === null || dateReadable(l.date, r.ocrText) ? 'parser' : 'ocr');
      if (!ok.merchant) {
        stages.add(l.merchantKey === null || merchantReadable(l.merchantKey, merchants, r.ocrText) ? 'profile' : 'ocr');
      }
    }
    for (const s of stages) failuresByStage[s] += 1;
  }

  const timingKeys = new Set(pairs.flatMap(({ r }) => Object.keys(r.timings)));
  const timings: AccuracyReport['timings'] = {};
  for (const key of timingKeys) {
    const values = pairs
      .map(({ r }) => r.timings[key])
      .filter((v): v is number => typeof v === 'number')
      .sort((a, b) => a - b);
    if (values.length) timings[key] = { p50: nearestRank(values, 50), p90: nearestRank(values, 90), max: values.at(-1)! };
  }

  const n = pairs.length;
  return {
    n,
    merchant: rate(counts.merchant, n),
    date: rate(counts.date, n),
    total: rate(counts.total, n),
    allThree: rate(counts.all, n),
    failuresByStage,
    timings,
    byTag: Object.fromEntries([...tagCounts].map(([tag, t]) => [tag, { n: t.n, allThree: rate(t.ok, t.n) }])),
  };
}
