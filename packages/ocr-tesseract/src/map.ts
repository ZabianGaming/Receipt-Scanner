import type { BBox, OcrLine, OcrPage } from '@receipts/domain';

/** The subset of a Tesseract.js page result this adapter reads. */
export interface TesseractBoxLike {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface TesseractWordLike {
  text: string;
  confidence: number;
  bbox: TesseractBoxLike;
}
export interface TesseractLineLike {
  text: string;
  confidence: number;
  bbox: TesseractBoxLike;
  words: TesseractWordLike[];
}
export interface TesseractPageLike {
  text: string;
  blocks: { paragraphs: { lines: TesseractLineLike[] }[] }[] | null;
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));

function box(b: TesseractBoxLike, w: number, h: number): BBox {
  const r = (v: number) => Math.round(v * 1e6) / 1e6;
  return { x0: r(clamp(b.x0 / w)), y0: r(clamp(b.y0 / h)), x1: r(clamp(b.x1 / w)), y1: r(clamp(b.y1 / h)) };
}

const conf = (c: number) => clamp(c / 100);

/** Tesseract block → paragraph → line → word tree to a normalized OCR page. */
export function mapTesseractPage(
  raw: TesseractPageLike,
  pageIndex: number,
  dims: { width: number; height: number },
): OcrPage {
  const lines: OcrLine[] = [];
  for (const block of raw.blocks ?? []) {
    for (const para of block.paragraphs) {
      for (const line of para.lines) {
        lines.push({
          text: line.text.replace(/\s+$/, ''),
          bbox: box(line.bbox, dims.width, dims.height),
          confidence: conf(line.confidence),
          words: line.words.map((w) => ({
            text: w.text,
            bbox: box(w.bbox, dims.width, dims.height),
            confidence: conf(w.confidence),
          })),
        });
      }
    }
  }
  return { index: pageIndex, width: dims.width, height: dims.height, lines };
}
