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

const SURE = 0.75;

const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;

/** Where a line is, going by most of its words. One that touches a logo can be read as much taller than the rest. */
function extent(line: OcrLine): { top: number; bottom: number } | null {
  const boxes = line.words.flatMap((word) => word.bbox ?? []);
  if (boxes.length > 2) return { top: median(boxes.map((box) => box.y0)), bottom: median(boxes.map((box) => box.y1)) };
  return line.bbox ? { top: line.bbox.y0, bottom: line.bbox.y1 } : null;
}

/**
 * Adds large lettering, such as a logo, that was only readable in a second reading of the top of
 * the page. `height` is that part's height in pixels of the page. Lines that were read well before are kept.
 */
export function addHeader(page: OcrPage, header: NormalizedOcrDocument, height: number): OcrPage {
  const part = height / page.height;
  const toPage = <T extends { bbox?: OcrLine['bbox'] }>(item: T): T =>
    item.bbox ? { ...item, bbox: { ...item.bbox, y0: round(item.bbox.y0 * part), y1: round(item.bbox.y1 * part) } } : item;
  const overlaps = (a: OcrLine, b: OcrLine) => {
    const [one, other] = [extent(a), extent(b)];
    if (!one || !other) return false;
    const shared = Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top);
    return shared > 0.5 * Math.min(one.bottom - one.top, other.bottom - other.top);
  };
  const isSure = (line: OcrLine) => (line.confidence ?? 0) >= SURE;
  const added = header.pages
    .flatMap((p) => p.lines)
    .filter((line) => line.bbox && isSure(line) && (line.text.match(/\p{L}/gu) ?? []).length >= 3)
    .map((line) => ({ ...toPage(line), words: line.words.map(toPage) }))
    .filter((line) => !page.lines.some((known) => isSure(known) && overlaps(line, known)));
  if (!added.length) return page;
  const kept = page.lines.filter((line) => !added.some((better) => overlaps(line, better)));
  const lines = [...kept];
  for (const line of added) {
    const next = lines.findIndex((other) => (extent(other)?.top ?? -1) > extent(line)!.top);
    lines.splice(next < 0 ? lines.length : next, 0, line);
  }
  return { ...page, lines };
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
