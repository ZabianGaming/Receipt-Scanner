import type { NormalizedOcrDocument } from '@receipts/domain';

/**
 * Provisional readability bands for the median character width (advance width, in pixels).
 * Calibrated by the iPhone run: below ~10 px small print stops being reliably readable.
 */
export const CHAR_PX = { tooSmall: 10, ok: 16 };
export type Readability = 'too small' | 'marginal' | 'ok' | 'unknown';

export function readability(px: number | null | undefined): Readability {
  if (px === null || px === undefined) return 'unknown';
  if (px < CHAR_PX.tooSmall) return 'too small';
  return px < CHAR_PX.ok ? 'marginal' : 'ok';
}

/** Median per-character width, in page pixels, over OCR words of 3+ characters that have boxes. */
export function medianCharWidth(doc: NormalizedOcrDocument): number | null {
  const widths: number[] = [];
  for (const page of doc.pages) {
    for (const line of page.lines) {
      for (const w of line.words) {
        const chars = w.text.trim().length;
        if (chars < 3 || !w.bbox) continue;
        widths.push(((w.bbox.x1 - w.bbox.x0) * page.width) / chars);
      }
    }
  }
  widths.sort((a, b) => a - b);
  return widths[Math.floor((widths.length - 1) / 2)] ?? null;
}
