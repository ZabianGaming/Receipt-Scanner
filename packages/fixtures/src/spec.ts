import type { FixtureLabel } from '@receipts/ocr-eval';

/** A synthetic receipt: invented layout, used to exercise the pipeline without real data. */
export interface ReceiptSpec {
  id: string;
  headerLines: string[];
  items: { name: string; amount: string }[];
  summaryLines: string[];
  footerLines: string[];
  expected: FixtureLabel;
  style?: { width: 'narrow' | 'wide'; faded?: boolean; rotateDeg?: number };
}
