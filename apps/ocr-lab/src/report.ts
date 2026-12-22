import type { NormalizedOcrDocument } from '@receipts/domain';
import type { PreprocessVariant } from '@receipts/image-processing';
import type { MerchantRecord, RecognitionResult } from '@receipts/merchant-profiles';
import { scoreRuns, type AccuracyReport, type FixtureLabel, type RunOutcome } from '@receipts/ocr-eval';

export interface LabRunRecord extends RunOutcome {
  sha256: string;
  bytes: number;
  mime: string;
  decoded: { width: number; height: number };
  variant: PreprocessVariant;
  recognition: RecognitionResult | null;
  ocr: NormalizedOcrDocument | null;
}

/** One accuracy report per preprocessing variant present in the records. */
export function reportsByVariant(
  records: LabRunRecord[],
  labels: FixtureLabel[],
  merchants: MerchantRecord[],
): Partial<Record<PreprocessVariant, AccuracyReport>> {
  const variants = [...new Set(records.map((r) => r.variant))];
  return Object.fromEntries(
    variants.map((v) => [v, scoreRuns(labels, records.filter((r) => r.variant === v), merchants)]),
  );
}
