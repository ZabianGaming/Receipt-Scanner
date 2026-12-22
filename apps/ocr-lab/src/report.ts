import type { NormalizedOcrDocument } from '@receipts/domain';
import type { PreprocessVariant } from '@receipts/image-processing';
import type { MerchantRecord, RecognitionResult } from '@receipts/merchant-profiles';
import { scoreRuns, type AccuracyReport, type FixtureLabel, type RunOutcome, type Stage } from '@receipts/ocr-eval';

/** The cropped, resized JPEG that would be stored instead of the original (ADR 0004), read again by OCR. */
export interface ArchiveRun {
  bytes: number;
  width: number;
  height: number;
  /** True when a receipt was detected and the image was cropped to it (with padding). */
  cropped: boolean;
  /** True when the canvas-area ceiling forced a smaller scale (very long receipts). */
  capped: boolean;
  cropConfidence: number | null;
  merchantKey: string | null;
  date: string | null;
  totalMinor: number | null;
  ocrText: string;
  /** Similarity of this OCR text to the original's, 0..1. */
  textAgreement?: number;
  timings: Record<string, number>;
  error?: { stage: Stage; message: string };
}

export interface LabRunRecord extends RunOutcome {
  sha256: string;
  bytes: number;
  mime: string;
  decoded: { width: number; height: number };
  variant: PreprocessVariant;
  recognition: RecognitionResult | null;
  ocr: NormalizedOcrDocument | null;
  archive?: ArchiveRun | null;
}

export const ARCHIVE_SUFFIX = ' · archive copy';

function archiveOutcome(r: LabRunRecord & { archive: ArchiveRun }): RunOutcome {
  const a = r.archive;
  return {
    file: r.file,
    merchantKey: a.merchantKey,
    date: a.date,
    totalMinor: a.totalMinor,
    ocrText: a.ocrText,
    timings: a.timings,
    ...(a.error ? { error: a.error } : {}),
  };
}

const hasArchive = (r: LabRunRecord): r is LabRunRecord & { archive: ArchiveRun } => !!r.archive;

/**
 * One accuracy report per preprocessing variant present in the records, plus
 * "<variant> · archive copy" for runs that also read the archive copy.
 */
export function reportsByVariant(
  records: LabRunRecord[],
  labels: FixtureLabel[],
  merchants: MerchantRecord[],
): Record<string, AccuracyReport> {
  const out: Record<string, AccuracyReport> = {};
  for (const v of new Set(records.map((r) => r.variant))) {
    const runs = records.filter((r) => r.variant === v);
    out[v] = scoreRuns(labels, runs, merchants);
    const archived = runs.filter(hasArchive);
    if (archived.length) out[`${v}${ARCHIVE_SUFFIX}`] = scoreRuns(labels, archived.map(archiveOutcome), merchants);
  }
  return out;
}

export interface ArchiveSummary {
  n: number;
  originalBytes: number;
  archiveBytes: number;
  /** archiveBytes / originalBytes. */
  ratio: number;
  cropped: number;
  capped: number;
  /** Runs whose archive read gave the same merchant, date and total as the original read. */
  sameFields: number;
  errors: number;
  medianTextAgreement: number | null;
}

export function archiveSummary(records: LabRunRecord[]): ArchiveSummary {
  const runs = records.filter(hasArchive);
  const originalBytes = runs.reduce((s, r) => s + r.bytes, 0);
  const archiveBytes = runs.reduce((s, r) => s + r.archive.bytes, 0);
  const agreements = runs
    .map((r) => r.archive.textAgreement)
    .filter((v): v is number => v !== undefined)
    .sort((a, b) => a - b);
  return {
    n: runs.length,
    originalBytes,
    archiveBytes,
    ratio: originalBytes ? archiveBytes / originalBytes : 0,
    cropped: runs.filter((r) => r.archive.cropped).length,
    capped: runs.filter((r) => r.archive.capped).length,
    sameFields: runs.filter(
      (r) =>
        !r.archive.error &&
        r.archive.merchantKey === r.merchantKey &&
        r.archive.date === r.date &&
        r.archive.totalMinor === r.totalMinor,
    ).length,
    errors: runs.filter((r) => r.archive.error).length,
    medianTextAgreement: agreements.length ? agreements[Math.floor((agreements.length - 1) / 2)]! : null,
  };
}

/** 1 − Levenshtein distance / longer length: 1 for identical text, 0 for nothing in common. */
export function textAgreement(a: string, b: string): number {
  const longer = Math.max(a.length, b.length);
  if (longer === 0) return 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return 1 - prev[b.length]! / longer;
}
