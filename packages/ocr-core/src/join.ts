import type { NormalizedOcrDocument, OcrLine, OcrPage } from '@receipts/domain';

/** The text read from one horizontal strip of a tall page. */
export interface StripText {
  doc: NormalizedOcrDocument;
  /** Position and height of the strip, in pixels of the whole page. */
  y: number;
  height: number;
}

const round = (value: number) => Math.round(value * 1e6) / 1e6;

/**
 * Puts strips back together as one page. Neighboring strips overlap, so each line is taken
 * from the strip that holds it further from the cut.
 */
export function joinStrips(strips: StripText[], width: number, height: number, index: number): OcrPage {
  const lines: OcrLine[] = [];
  strips.forEach((strip, i) => {
    const before = strips[i - 1];
    const after = strips[i + 1];
    const top = before ? (strip.y + before.y + before.height) / 2 : -Infinity;
    const bottom = after ? (after.y + strip.y + strip.height) / 2 : Infinity;
    const toPage = <T extends { bbox?: OcrLine['bbox'] }>(item: T): T => {
      if (!item.bbox) return item;
      const { x0, x1, y0, y1 } = item.bbox;
      return { ...item, bbox: { x0, x1, y0: round((strip.y + y0 * strip.height) / height), y1: round((strip.y + y1 * strip.height) / height) } };
    };
    for (const line of strip.doc.pages.flatMap((page) => page.lines)) {
      const middle = line.bbox ? strip.y + ((line.bbox.y0 + line.bbox.y1) / 2) * strip.height : strip.y + strip.height / 2;
      if (middle >= top && middle < bottom) lines.push({ ...toPage(line), words: line.words.map(toPage) });
    }
  });
  return { index, width, height, lines };
}

/** One document for a receipt photographed in several pictures. */
export function joinPages(pages: OcrPage[], docs: NormalizedOcrDocument[]): NormalizedOcrDocument {
  const first = docs[0];
  return {
    schemaVersion: 1,
    engine: first?.engine ?? { id: 'none', version: '1' },
    language: first?.language ?? 'eng',
    pages: pages.map((page, index) => ({ ...page, index })),
    text: pages.flatMap((page) => page.lines.map((line) => line.text)).join('\n'),
    durationMs: docs.reduce((sum, doc) => sum + doc.durationMs, 0),
    warnings: [...new Set(docs.flatMap((doc) => doc.warnings))],
  };
}
