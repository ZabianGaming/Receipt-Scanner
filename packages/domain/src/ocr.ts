/** Bounding box normalized to 0..1 of the prepared page image; origin top-left. */
export interface BBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** `confidence` is 0..1 on the engine's own scale; not comparable across engines. */
export interface OcrWord {
  text: string;
  bbox?: BBox;
  confidence?: number;
}

export interface OcrLine {
  text: string;
  words: OcrWord[];
  bbox?: BBox;
  confidence?: number;
}

export interface OcrPage {
  index: number;
  /** Pixel size of the prepared image the engine read. */
  width: number;
  height: number;
  lines: OcrLine[];
}

export interface NormalizedOcrDocument {
  schemaVersion: 1;
  engine: { id: string; version: string; model?: string };
  language: string;
  pages: OcrPage[];
  text: string;
  durationMs: number;
  warnings: string[];
}
