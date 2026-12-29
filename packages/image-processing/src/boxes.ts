import type { RasterImage } from './raster.ts';

const DARK = 120;
/** Light print on black comes out thinner than dark print, so it is made this much stronger. */
const STRENGTH = 1.5;
const middle = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!;

/** The straight line along one side of a shape, or null when the side isn't straight, as with letters. */
function side(points: Int32Array, tolerance: number): ((x: number) => number) | null {
  const third = Math.max(1, Math.floor(points.length / 3));
  const left = middle([...points.subarray(0, third)]);
  const right = middle([...points.subarray(points.length - third)]);
  const slope = (right - left) / Math.max(1, points.length - third);
  const at = (x: number) => left + slope * (x - third / 2);
  let near = 0;
  points.forEach((y, x) => (near += Math.abs(y - at(x)) <= tolerance ? 1 : 0));
  return near >= 0.75 * points.length ? at : null;
}

/** Tells a box with light print from dark print, whose letters leave more light than dark. */
function isBox(isDark: (i: number) => boolean, width: number, x0: number, w: number, top: (x: number) => number, bottom: (x: number) => number, tolerance: number): boolean {
  const h = Math.round(bottom(w / 2) - top(w / 2)) + 1;
  const rows = new Int32Array(h);
  let dark = 0;
  let full = 0;
  for (let x = 0; x < w; x++) {
    const from = Math.round(top(x));
    let [first, last] = [h, -1];
    for (let row = 0; row < h; row++) {
      if (!isDark((from + row) * width + x0 + x)) continue;
      rows[row]! += 1;
      dark += 1;
      if (row < first) first = row;
      last = row;
    }
    if (first <= tolerance + 1 && last >= h - 2 - tolerance) full += 1;
  }
  const part = dark / (w * h);
  // Without any print it is only a bar, and light from side to side means several lines.
  return part >= 0.62 && part < 0.97 && full > 0.7 * w && rows.every((count) => count > 0.25 * w);
}

interface Bounds {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** The bounds of the wide rows of a dark area, without what hangs from them. A line drawn across a box is much narrower than the box. */
function wideRows(area: number[], imageWidth: number, y0: number, height: number, least: number): Bounds | null {
  const rows = Array.from({ length: height }, () => [] as number[]);
  for (const i of area) rows[Math.floor(i / imageWidth) - y0]!.push(i % imageWidth);
  let best: Bounds | null = null;
  let current: Bounds | null = null;
  for (const [n, row] of rows.entries()) {
    row.sort((a, b) => a - b);
    let [from, to, start] = [0, -1, 0];
    for (let k = 1; k <= row.length; k++) {
      if (k < row.length && row[k] === row[k - 1]! + 1) continue;
      if (row[k - 1]! - row[start]! > to - from) [from, to] = [row[start]!, row[k - 1]!];
      start = k;
    }
    if (to - from + 1 < least) continue;
    const y = y0 + n;
    // The strokes of large digits can cut a few rows of a box short.
    if (current && y - current.y1 <= 4 && from <= current.x1 && to >= current.x0) {
      current = { x0: Math.min(current.x0, from), x1: Math.max(current.x1, to), y0: current.y0, y1: y };
    } else current = { x0: from, x1: to, y0: y, y1: y };
    if (!best || current.y1 - current.y0 >= best.y1 - best.y0) best = current;
  }
  return best;
}

/**
 * Turns white print on a black box, such as a highlighted total, into black print on white. Needs a grayscale
 * image with full contrast, of an upright receipt. Text readers mostly fail on such boxes. Nothing above
 * `from` is changed, because the bold lettering of a logo can look like a box.
 */
export function invertBoxes(img: RasterImage, from = 0): RasterImage {
  const { width, height } = img;
  const out = new Uint8ClampedArray(img.data);
  const isDark = (i: number) => img.data[i * 4]! < DARK;
  // White digits often cut a box into pieces, so narrow gaps are closed first.
  const gap = Math.round(0.012 * width);
  const closed = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    let last = -Infinity;
    for (let i = y * width; i < (y + 1) * width; i++) {
      if (!isDark(i)) continue;
      closed.fill(1, i - last <= gap + 1 ? last : i, i + 1);
      last = i;
    }
  }
  const [minHeight, maxHeight] = [Math.max(8, 0.028 * width), 0.12 * width];
  const found: number[] = [];
  for (let start = 0; start < closed.length; start++) {
    if (!closed[start]) continue;
    // One connected dark area. `found` is both the list of its pixels and the queue.
    found.length = 0;
    found.push(start);
    closed[start] = 0;
    let [x0, x1, y0, y1] = [width, 0, height, 0];
    for (let n = 0; n < found.length; n++) {
      const i = found[n]!;
      const x = i % width;
      const y = (i - x) / width;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      const visit = (next: number) => {
        if (!closed[next]) return;
        closed[next] = 0;
        found.push(next);
      };
      if (x > 0) visit(i - 1);
      if (x < width - 1) visit(i + 1);
      if (y > 0) visit(i - width);
      if (y < height - 1) visit(i + width);
    }
    if (y1 - y0 + 1 > maxHeight) {
      // A pen line that a store draws across the receipt can connect a box with the print around it.
      const box = wideRows(found, width, y0, y1 - y0 + 1, 4 * minHeight);
      if (!box) continue;
      ({ x0, x1, y0, y1 } = box);
      const inside = found.filter((i) => i % width >= x0 && i % width <= x1 && i >= y0 * width && i < (y1 + 1) * width);
      found.length = 0;
      for (const i of inside) found.push(i);
    }
    const [w, h] = [x1 - x0 + 1, y1 - y0 + 1];
    if (h < minHeight || h > maxHeight || w < 4 * h || y0 < from || found.length < 0.5 * w * h) continue;
    const tops = new Int32Array(w).fill(height);
    const bottoms = new Int32Array(w).fill(-1);
    for (const i of found) {
      const column = (i % width) - x0;
      const y = Math.floor(i / width);
      if (y < tops[column]!) tops[column] = y;
      if (y > bottoms[column]!) bottoms[column] = y;
    }
    const tolerance = Math.max(1.5, 0.12 * h);
    const top = side(tops, tolerance);
    const bottom = side(bottoms, tolerance);
    if (!top || !bottom) continue;
    if (!isBox(isDark, width, x0, w, top, bottom, tolerance)) continue;
    const edge = Math.round(0.06 * h);
    const rim = Math.max(1, Math.round(0.08 * h));
    // The print and paper become as dark and light as those around the box.
    const inks: number[] = [];
    const papers: number[] = [];
    for (let x = x0; x <= x1; x++) {
      const [first, last] = [Math.round(top(x - x0)), Math.round(bottom(x - x0))];
      for (let y = first + edge; y <= last - edge; y++) inks.push(img.data[(y * width + x) * 4]!);
      for (const y of [first - rim - 1, last + rim + 1]) if (y >= 0 && y < height) papers.push(img.data[(y * width + x) * 4]!);
    }
    const paper = papers.length ? middle(papers) : 255;
    inks.sort((a, b) => a - b);
    const darkest = inks[Math.floor(0.3 * inks.length)]!;
    const white = Math.max(darkest + 2, inks[Math.floor(0.97 * inks.length)]!);
    // Worn black has pale specks, which would remain as dirt between the characters.
    const black = Math.min(inks[Math.floor(0.7 * inks.length)]!, (darkest + white) / 2);
    const inverted = (v: number) => paper * (1 - Math.min(1, Math.max(0, (STRENGTH * (v - black)) / (white - black))));
    for (let x = Math.max(0, x0 - rim); x <= Math.min(width - 1, x1 + rim); x++) {
      const [first, last] = [Math.round(top(x - x0)), Math.round(bottom(x - x0))];
      for (let y = Math.max(0, first - rim); y <= Math.min(height - 1, last + rim); y++) {
        const i = (y * width + x) * 4;
        // The edges of the box would remain as a thin frame, so they are left out.
        const inside = x > x0 && x < x1 && y >= first + edge && y <= last - edge;
        out[i] = out[i + 1] = out[i + 2] = inside ? inverted(img.data[i]!) : paper;
      }
    }
  }
  return { width, height, data: out };
}
