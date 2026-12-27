import type { OcrLine } from '@receipts/domain';

/** The parts of a PDF.js text item that are used here. Positions are measured from the bottom left. */
export interface PdfText {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** Puts a PDF's pieces of text back into lines, top to bottom. */
export function pdfLines(items: PdfText[], width: number, height: number): OcrLine[] {
  const pieces = items
    .filter((item) => item.str.trim())
    .map((item) => {
      const x = item.transform[4] ?? 0;
      const size = item.height || Math.abs(item.transform[3] ?? 0) || 1;
      const base = height - (item.transform[5] ?? 0);
      const bbox = { x0: clamp(x / width), y0: clamp((base - size) / height), x1: clamp((x + item.width) / width), y1: clamp(base / height) };
      return { text: item.str.trim().replace(/\s+/g, ' '), x, base, size, bbox };
    })
    .sort((a, b) => a.base - b.base);

  const rows: (typeof pieces)[] = [];
  for (const piece of pieces) {
    const row = rows.at(-1);
    if (row && piece.base - row[0]!.base < row[0]!.size / 2) row.push(piece);
    else rows.push([piece]);
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    const boxes = row.map((piece) => piece.bbox);
    return {
      text: row.map((piece) => piece.text).join(' '),
      words: row.map(({ text, bbox }) => ({ text, bbox })),
      bbox: {
        x0: Math.min(...boxes.map((b) => b.x0)),
        y0: Math.min(...boxes.map((b) => b.y0)),
        x1: Math.max(...boxes.map((b) => b.x1)),
        y1: Math.max(...boxes.map((b) => b.y1)),
      },
    };
  });
}
