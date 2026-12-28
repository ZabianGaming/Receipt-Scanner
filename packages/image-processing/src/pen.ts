import type { RasterImage } from './raster.ts';

/** How colorful a pixel of ink is, and how much of its brightness that is. Tinted paper and black print are far below. */
const LEAST_COLOR = 40;
const LEAST_PART = 0.35;
/** The pale edge of a stroke. */
const EDGE_COLOR = 16;
/** How wide that edge is, and how large the gaps in it may be, as parts of the width. */
const EDGE = 0.005;
const GAP = 0.0035;
/** Printed characters are smaller than this part of the width. */
const LEAST_LENGTH = 0.12;
/** Print cuts a stroke into pieces. Those this long and this close to a long one belong to it. */
const LEAST_PIECE = 0.005;
const NEAR = 0.05;
/** A stroke covers little of the area it spans. A colored picture or label covers more. */
const MOST_COVER = 0.3;

/**
 * Paints over long strokes of a colored pen or marker, such as the line a store draws at its exit, because
 * print that it crosses is often not read at all. Black print below it is kept. Nothing above `from` is
 * changed, where a colored logo may be. Needs the image in color.
 */
export function removePen(img: RasterImage, from = 0): RasterImage {
  const { width, height, data } = img;
  const color = (i: number) => {
    const [r, g, b] = [data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!];
    const most = Math.max(r, g, b);
    const range = most - Math.min(r, g, b);
    return { range, isInk: range >= LEAST_COLOR && range >= LEAST_PART * most };
  };
  const ink = new Uint8Array(width * height);
  let any = false;
  for (let i = Math.max(0, Math.ceil(from)) * width; i < ink.length; i++) if (color(i).isInk) any = Boolean((ink[i] = 1));
  if (!any) return img;

  const pen = new Uint8Array(ink.length);
  const gap = Math.max(2, Math.round(GAP * width));
  const pieces: { pixels: number[]; x0: number; x1: number; y0: number; y1: number; isPen: boolean }[] = [];
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start]) continue;
    const found = [start];
    ink[start] = 0;
    let [x0, x1, y0, y1] = [width, 0, height, 0];
    for (let n = 0; n < found.length; n++) {
      const x = found[n]! % width;
      const y = (found[n]! - x) / width;
      [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)];
      for (let dy = -gap; dy <= gap; dy++) {
        for (let dx = -gap; dx <= gap; dx++) {
          const [nx, ny] = [x + dx, y + dy];
          if (nx < 0 || ny < 0 || nx >= width || ny >= height || !ink[ny * width + nx]) continue;
          ink[ny * width + nx] = 0;
          found.push(ny * width + nx);
        }
      }
    }
    const [w, h] = [x1 - x0 + 1, y1 - y0 + 1];
    const length = Math.max(w, h);
    // A straight line fills its own narrow box.
    if (length < LEAST_PIECE * width || (Math.min(w, h) > 0.03 * width && found.length > MOST_COVER * w * h)) continue;
    pieces.push({ pixels: found, x0, x1, y0, y1, isPen: length >= LEAST_LENGTH * width });
  }
  const strokes = pieces.filter((piece) => piece.isPen);
  if (!strokes.length) return img;
  // The list grows while it is walked.
  for (const stroke of strokes) {
    for (const i of stroke.pixels) pen[i] = 1;
    for (const piece of pieces) {
      if (piece.isPen || Math.max(piece.x0 - stroke.x1, stroke.x0 - piece.x1, piece.y0 - stroke.y1, stroke.y0 - piece.y1) > NEAR * width) continue;
      piece.isPen = true;
      strokes.push(piece);
    }
  }

  for (let step = 0; step < Math.max(3, EDGE * width); step++) {
    const edge: number[] = [];
    for (let i = 0; i < pen.length; i++) {
      if (pen[i] || !(pen[i - 1] || pen[i + 1] || pen[i - width] || pen[i + width])) continue;
      if (color(i).range >= EDGE_COLOR) edge.push(i);
    }
    for (const i of edge) pen[i] = 1;
  }

  // The lightest spot nearby is paper, whatever print is around it.
  const out = new Uint8ClampedArray(data);
  const reach = Math.max(6, Math.round(0.02 * width));
  const step = Math.max(1, Math.round(reach / 6));
  for (let i = 0; i < pen.length; i++) {
    if (!pen[i]) continue;
    const x = i % width;
    const y = (i - x) / width;
    let paper = -1;
    const look = (nx: number, ny: number) => {
      const n = ny * width + nx;
      if (nx >= 0 && ny >= 0 && nx < width && ny < height && !pen[n] && (paper < 0 || data[n * 4 + 1]! > data[paper * 4 + 1]!)) paper = n;
    };
    for (let far = step; far <= reach; far += step) {
      look(x - far, y);
      look(x + far, y);
      look(x, y - far);
      look(x, y + far);
    }
    if (paper >= 0) for (let c = 0; c < 3; c++) out[i * 4 + c] = data[paper * 4 + c]!;
  }
  return { width, height, data: out };
}
