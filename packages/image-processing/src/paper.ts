/** A quality that sets paper apart from what it lies on, one value per detection cell. */
export interface Cue {
  w: number;
  h: number;
  values: Float32Array;
}

export interface CellBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Splits values into two classes (Otsu) and gives the mean of each. */
export function otsu(values: Float32Array): { threshold: number; lowMean: number; highMean: number } {
  const hist = new Float64Array(256);
  for (const v of values) hist[Math.max(0, Math.min(255, Math.round(v)))]! += 1;
  const n = values.length;
  let sumAll = 0;
  for (let v = 0; v < 256; v++) sumAll += v * hist[v]!;
  let sumLow = 0;
  let low = 0;
  let best = -1;
  let result = { threshold: 127, lowMean: 0, highMean: 0 };
  for (let t = 0; t < 256; t++) {
    low += hist[t]!;
    if (low === 0) continue;
    const high = n - low;
    if (high === 0) break;
    sumLow += t * hist[t]!;
    const lowMean = sumLow / low;
    const highMean = (sumAll - sumLow) / high;
    const between = low * high * (lowMean - highMean) ** 2;
    if (between > best) {
      best = between;
      result = { threshold: t, lowMean, highMean };
    }
  }
  return result;
}

export interface Area {
  box: CellBox;
  cells: number[];
}

/** Connected areas of at least `least` cells. */
export function areasOf(mask: Uint8Array, w: number, h: number, least: number): Area[] {
  const areas: Area[] = [];
  const seen = new Uint8Array(w * h);
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const box = { x0: w, y0: h, x1: -1, y1: -1 };
    const cells = [start];
    seen[start] = 1;
    // The list grows while it is walked.
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i]!;
      const x = c % w;
      const y = (c - x) / w;
      if (x < box.x0) box.x0 = x;
      if (x > box.x1) box.x1 = x;
      if (y < box.y0) box.y0 = y;
      if (y > box.y1) box.y1 = y;
      for (const next of [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, y > 0 ? c - w : -1, y < h - 1 ? c + w : -1]) {
        if (next < 0 || !mask[next] || seen[next]) continue;
        seen[next] = 1;
        cells.push(next);
      }
    }
    if (cells.length >= least) areas.push({ box, cells });
  }
  return areas;
}

export type Point = [x: number, y: number];

const cross = ([ax, ay]: Point, [bx, by]: Point, [cx, cy]: Point) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

/** The convex outline around an area. */
function outlineOf({ box, cells }: Area, w: number): Point[] {
  const left = new Map<number, number>();
  const right = new Map<number, number>();
  for (const c of cells) {
    const x = c % w;
    const y = (c - x) / w;
    left.set(y, Math.min(left.get(y) ?? x, x));
    right.set(y, Math.max(right.get(y) ?? x, x));
  }
  const half = (edge: Map<number, number>, offset: number, side: 1 | -1) => {
    const points: Point[] = [];
    for (let y = box.y0; y <= box.y1; y++) {
      for (const point of [[edge.get(y)! + offset, y], [edge.get(y)! + offset, y + 1]] satisfies Point[]) {
        while (points.length > 1 && cross(points.at(-2)!, points.at(-1)!, point) * side <= 0) points.pop();
        points.push(point);
      }
    }
    return points;
  };
  return [...half(right, 1, 1), ...half(left, 0, -1).reverse()];
}

/** How much of its outline an area fills, from 0 to 1. A sheet of paper is close to 1 at any angle; stains and grain are not. */
export function solidity(area: Area, w: number): number {
  const points = outlineOf(area, w);
  const twice = points.reduce((sum, [x, y], i) => {
    const [nx, ny] = points[(i + 1) % points.length]!;
    return sum + x * ny - nx * y;
  }, 0);
  return area.cells.length / Math.max(1, Math.abs(twice) / 2);
}

/** How far a sheet is turned, in radians from -45 to 45 degrees, or 0 when its edges don't agree. Edges cut off by the frame are ignored. */
function roughTilt(outline: Point[], w: number, h: number): number {
  let cos = 0;
  let sin = 0;
  let total = 0;
  outline.forEach(([x, y], i) => {
    const [nx, ny] = outline[(i + 1) % outline.length]!;
    if ((x <= 1 && nx <= 1) || (y <= 1 && ny <= 1) || (x >= w - 1 && nx >= w - 1) || (y >= h - 1 && ny >= h - 1)) return;
    const length = Math.hypot(nx - x, ny - y);
    // Four times the angle is the same for all four sides of a sheet.
    const angle = 4 * Math.atan2(ny - y, nx - x);
    cos += Math.cos(angle) * length;
    sin += Math.sin(angle) * length;
    total += length;
  });
  return total && Math.hypot(cos, sin) / total > 0.6 ? Math.atan2(sin, cos) / 4 : 0;
}

export const rotate = ([x, y]: Point, angle: number): Point => [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];

const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** Where each row of an area starts and ends, after turning it back by `tilt`. */
function rowsOf({ cells }: Area, w: number, tilt: number): { y: number; left: number; right: number }[] {
  const rows = new Map<number, { y: number; left: number; right: number }>();
  for (const c of cells) {
    const [x, y] = rotate([(c % w) + 0.5, Math.floor(c / w) + 0.5], -tilt);
    const key = Math.floor(y);
    const row = rows.get(key);
    if (!row) rows.set(key, { y: key, left: x - 0.5, right: x + 0.5 });
    else {
      row.left = Math.min(row.left, x - 0.5);
      row.right = Math.max(row.right, x + 0.5);
    }
  }
  const all = [...rows.values()].sort((a, b) => a.y - b.y);
  const usual = median(all.map((row) => row.right - row.left));
  return all.filter((row) => row.right - row.left > usual / 2);
}

/** Part of the paper's width that is left out on each side, because background beside it would be read as letters. */
const TRIM = 0.025;
/** How far an edge may bend away from a straight line, as part of the paper's width. */
const BOW = 0.03;

/** The outline of a sheet and how far it is turned. It follows paper that isn't quite flat, and ignores spots that touch its edge. */
export function shapeOf(area: Area, w: number, h: number): { outline: Point[]; tilt: number } {
  const rough = roughTilt(outlineOf(area, w), w, h);
  const first = rowsOf(area, w, rough);
  const half = Math.floor(first.length / 2);
  const slopes = (['left', 'right'] as const).flatMap((side) => first.slice(half).map((row, i) => (row[side] - first[i]![side]) / Math.max(1, row.y - first[i]!.y)));
  const tilt = rough - Math.atan(median(slopes));
  const rows = rowsOf(area, w, tilt);
  const reach = Math.max(2, Math.round(rows.length * 0.05));
  const width = median(rows.map((row) => row.right - row.left));
  const trim = TRIM * width;
  const edge = (side: 'left' | 'right') => {
    const usual = median(rows.map((row) => row[side]));
    const bow = BOW * width;
    return rows.map((_, i) => {
      const x = median(rows.slice(Math.max(0, i - reach), i + reach + 1).map((row) => row[side]));
      return Math.min(usual + bow, Math.max(usual - bow, x));
    });
  };
  const right = edge('right').map((x, i): Point => [x - trim, rows[i]!.y + (i === rows.length - 1 ? 1 : 0)]);
  const left = edge('left').map((x, i): Point => [x + trim, rows[i]!.y + (i === rows.length - 1 ? 1 : 0)]);
  return { outline: [...right, ...left.reverse()].map((point) => rotate(point, tilt)), tilt };
}

/** Averages each cell with its neighbors, so that grain in stone or cloth evens out. */
export function blur({ w, h, values }: Cue, radius: number): Cue {
  const pass = (from: Float32Array, length: number, lines: number, step: number, lineStep: number) => {
    const to = new Float32Array(from.length);
    for (let line = 0; line < lines; line++) {
      for (let i = 0; i < length; i++) {
        let sum = 0;
        let count = 0;
        for (let j = Math.max(0, i - radius); j <= Math.min(length - 1, i + radius); j++) {
          sum += from[line * lineStep + j * step]!;
          count += 1;
        }
        to[line * lineStep + i * step] = sum / count;
      }
    }
    return to;
  };
  return { w, h, values: pass(pass(values, w, h, 1, w), h, w, w, 1) };
}

/** Everything that can't be reached from the edge of the frame without crossing `mask`. */
function filled(mask: Uint8Array, w: number, h: number): Uint8Array {
  const open = mask.map((v) => (v ? 0 : 1));
  const out = new Uint8Array(mask.length).fill(1);
  for (const { box, cells } of areasOf(open, w, h, 1)) {
    if (box.x0 === 0 || box.y0 === 0 || box.x1 === w - 1 || box.y1 === h - 1) for (const c of cells) out[c] = 0;
  }
  return out;
}

/** Removes specks and thin parts, also where they touch a larger area. */
function tidied(mask: Uint8Array, w: number, h: number): Uint8Array {
  const near = (from: Uint8Array, above: number) => Uint8Array.from(blur({ w, h, values: Float32Array.from(from) }, TIDY).values, (v) => (v > above ? 1 : 0));
  const shrink = (from: Uint8Array) => near(from, 0.999);
  const grow = (from: Uint8Array) => near(from, 0.0001);
  return grow(shrink(mask));
}

const TIDY = 4;
const LEAST_AREA = 0.04;
const LEAST_SOLIDITY = 0.8;
/** At a real edge the value changes at once. Light that fades across one sheet does not. */
const LEAST_EDGE = 0.55;
const EDGE_REACH = 4;

/**
 * The one sheet of paper that stands out by a cue where paper has the higher values, or null
 * when nothing has the shape and the edges of a sheet.
 */
export function findSheet(cue: Cue, leastGap: number): Area | null {
  const { w, h, values } = cue;
  const { threshold, lowMean, highMean } = otsu(values);
  const gap = highMean - lowMean;
  if (gap < leastGap) return null;
  const mask = tidied(filled(Uint8Array.from(values, (v) => (v > threshold ? 1 : 0)), w, h), w, h);
  const [area] = areasOf(mask, w, h, LEAST_AREA * w * h).sort((a, b) => b.cells.length - a.cells.length);
  if (!area || solidity(area, w) < LEAST_SOLIDITY) return null;

  const own = new Uint8Array(w * h);
  for (const c of area.cells) own[c] = 1;
  let inside = 0;
  let outside = 0;
  let edges = 0;
  const { x0, y0, x1, y1 } = area.box;
  /** Compares both sides of the edge that is met when moving from a side of the box into it. */
  const compare = (x: number, y: number, dx: number, dy: number) => {
    while (!own[y * w + x]) {
      x += dx;
      y += dy;
    }
    const [ix, iy, ox, oy] = [x + dx * EDGE_REACH, y + dy * EDGE_REACH, x - dx * EDGE_REACH, y - dy * EDGE_REACH];
    if ([ix, ox].some((v) => v < 0 || v >= w) || [iy, oy].some((v) => v < 0 || v >= h)) return;
    inside += values[iy * w + ix]!;
    outside += values[oy * w + ox]!;
    edges += 1;
  };
  for (let y = y0; y <= y1; y++) for (const [x, dx] of [[x0, 1], [x1, -1]] as const) compare(x, y, dx, 0);
  for (let x = x0; x <= x1; x++) for (const [y, dy] of [[y0, 1], [y1, -1]] as const) compare(x, y, 0, dy);
  // Paper that reaches the sides of the frame has little to compare with.
  if (edges < (x1 - x0 + y1 - y0 + 2) / 2) return null;
  return (inside - outside) / edges >= LEAST_EDGE * gap ? area : null;
}
