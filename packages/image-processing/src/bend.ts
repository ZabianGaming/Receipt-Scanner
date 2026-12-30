import { blur, otsu, type Point } from './paper.ts';
import type { RasterImage } from './raster.ts';

/** Where the paper runs in a picture whose rows of print aren't level, such as a long receipt that curls. */
export interface Bend {
  /** The middle of the paper and the slope of its print, one step further along the paper each time. */
  path: { x: number; y: number; angle: number }[];
  step: number;
  /** Width of the paper with a margin. */
  width: number;
  /** Where the paper starts and ends in each row of the picture. */
  edges: { left: number; right: number }[];
  /** Brightness of the paper. */
  tone: number;
}

const DEGREE = Math.PI / 180;
const STEEPEST = 40;
/** Slopes are first compared at this distance, in degrees. */
const COARSE = 2;
/** Height of the window in which a slope is measured, and the distance between windows, as parts of the paper's width. */
const WINDOW = 0.08;
const SPACING = 0.03;
/** Part of the paper's width that is looked at, because its edges are not print. */
const REACH = 0.42;
/** How much a change of slope between neighboring windows must gain, per degree. */
const STIFFNESS = 0.06;
/** Rows must stand out this much more than at most other slopes, and than when they are taken for level. */
const CLEAR = 3;
const CLEARLY_SLANTED = 1.5;
/** Rows that are closer to level than this can be read as they are. */
const LEVEL = 1.5;
/** Part of the paper on which that must be so. Loose words and large letters seem slanted in a few places on any receipt. */
const LEAST_SLANTED = 0.35;
/** How much brighter the paper must be than what is around it, because its edges are needed. */
const LEAST_CONTRAST = 60;
/** A sheet that isn't at least this many times as high as wide has no room to curl. */
const LEAST_SHAPE = 1.2;

const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const average = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
/** Averages each value with its neighbors on both sides. */
const smooth = (values: number[], reach: number) => values.map((_, i) => average(values.slice(Math.max(0, i - reach), i + reach + 1)));

function luminance({ width, height, data }: RasterImage): Float32Array {
  const out = new Float32Array(width * height);
  for (let i = 0; i < out.length; i++) out[i] = 0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!;
  return out;
}

/** The widest bright run of each row. Short gaps, such as thick letters, are part of it. */
function runs(bright: Uint8Array, w: number, h: number): ({ left: number; right: number } | null)[] {
  const gap = Math.round(w * 0.02);
  return Array.from({ length: h }, (_, y) => {
    let best: { left: number; right: number } | null = null;
    let left = -1;
    let last = -1;
    for (let x = 0; x <= w; x++) {
      if (x < w && bright[y * w + x]) {
        if (left < 0) left = x;
        last = x;
      } else if (left >= 0 && (x === w || x - last > gap)) {
        if (!best || last - left > best.right - best.left) best = { left, right: last };
        left = -1;
      }
    }
    return best;
  });
}

/**
 * Follows the print down the paper, by finding for each part the slope at which its rows stand out
 * most. Null when the print is level anyway, or too faint to tell.
 */
export function findBend(image: RasterImage): Bend | null {
  const { width: w, height: h } = image;
  const light = luminance(image);
  const around = blur({ w, h, values: light }, Math.max(3, Math.round(w * 0.016))).values;
  const { threshold, lowMean, highMean } = otsu(around);
  if (highMean - lowMean < LEAST_CONTRAST) return null;
  const ink = new Float32Array(w * h);
  for (let i = 0; i < ink.length; i++) if (around[i]! > threshold) ink[i] = Math.min(60, Math.max(0, around[i]! - light[i]! - 12));

  const rows = runs(Uint8Array.from(around, (v) => (v > threshold ? 1 : 0)), w, h);
  const found = rows.flatMap((row, y) => (row ? [{ y, middle: (row.left + row.right) / 2, width: row.right - row.left }] : []));
  if (found.length < h / 3) return null;
  const paper = median(found.map((row) => row.width));
  const wide = found.filter((row) => row.width > paper * 0.6);
  const [top, bottom] = [wide[0]?.y ?? 0, wide.at(-1)?.y ?? 0];
  if (paper < 100 || bottom - top < LEAST_SHAPE * paper) return null;

  const spacing = Math.max(4, SPACING * paper);
  const count = Math.floor((bottom - top) / spacing) + 1;
  const middleAt = (y: number) => median(wide.filter((row) => Math.abs(row.y - y) <= spacing * 1.5).map((row) => row.middle)) || w / 2;
  const centers = Array.from({ length: count }, (_, i): Point => [middleAt(top + i * spacing), top + i * spacing]);

  const reach = REACH * paper;
  const half = Math.round(WINDOW * paper);
  const apart = Math.max(2, paper / 120);
  const sharpness = ([cx, cy]: Point, angle: number) => {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    let before = 0;
    let total = 0;
    let changes = 0;
    for (let s = -half; s <= half; s++) {
      let row = 0;
      for (let t = -reach; t <= reach; t += apart) {
        const x = Math.round(cx + t * cos - s * sin);
        const y = Math.round(cy + t * sin + s * cos);
        if (x >= 0 && x < w && y >= 0 && y < h) row += ink[y * w + x]!;
      }
      if (s > -half) changes += (row - before) ** 2;
      before = row;
      total += row;
    }
    return changes / (total + (reach * half * 0.15) / apart) ** 2;
  };

  // Best slope of every window, given that slopes change gradually.
  const slopes = Array.from({ length: (2 * STEEPEST) / COARSE + 1 }, (_, i) => i * COARSE - STEEPEST);
  const usuals: number[] = [];
  const gains = centers.map((center) => {
    const values = slopes.map((degrees) => sharpness(center, degrees * DEGREE));
    const usual = median(values) || 1;
    usuals.push(usual);
    return values.map((value) => Math.min(2, Math.log(Math.max(1, value / usual))));
  });
  const stiffness = STIFFNESS * COARSE;
  let scores = gains[0]!;
  const from: number[][] = [];
  for (const gain of gains.slice(1)) {
    const back: number[] = [];
    const next = gain.map((value, i) => {
      let best = 0;
      for (let j = 1; j < scores.length; j++) if (scores[j]! - stiffness * Math.abs(i - j) > scores[best]! - stiffness * Math.abs(i - best)) best = j;
      back.push(best);
      return value + scores[best]! - stiffness * Math.abs(i - best);
    });
    from.push(back);
    scores = next;
  }
  let at = scores.indexOf(Math.max(...scores));
  const chosen = [at];
  for (const back of from.toReversed()) chosen.unshift((at = back[at]!));
  const fine = chosen.map((i, n) => {
    const options = Array.from({ length: 13 }, (_, k) => slopes[i]! + (k - 6) / 4);
    const values = options.map((degrees) => sharpness(centers[n]!, degrees * DEGREE));
    return options[values.indexOf(Math.max(...values))]!;
  });
  const slanted = fine.filter((degrees, n) => {
    const own = sharpness(centers[n]!, degrees * DEGREE);
    return Math.abs(degrees) >= LEVEL && own > CLEAR * usuals[n]! && own > CLEARLY_SLANTED * sharpness(centers[n]!, 0);
  });
  if (slanted.length < LEAST_SLANTED * count) return null;
  const angles = smooth(fine, 1);

  const angleAt = (y: number) => {
    const i = Math.min(count - 1, Math.max(0, (y - top) / spacing));
    const [a, b] = [angles[Math.floor(i)]!, angles[Math.ceil(i)]!];
    return (a + (b - a) * (i % 1)) * DEGREE;
  };
  const step = Math.max(1, spacing / 8);
  const path: Bend['path'] = [];
  let [x, y] = [centers[0]![0], Math.max(0, top - spacing)];
  while (y < Math.min(h, bottom + spacing) && path.length < 20_000) {
    const angle = angleAt(y);
    path.push({ x, y, angle });
    // The middle of the paper corrects small errors that would add up.
    const drift = Math.max(-1, Math.min(1, (middleAt(y) - x) / paper)) * step * 0.5;
    x += -Math.sin(angle) * step + drift * Math.cos(angle);
    y += Math.cos(angle) * step + drift * Math.sin(angle);
  }
  // Large letters and folds may interrupt a row, so the rows around it count too.
  const near = Math.round(paper * 0.1);
  const edges = Array.from({ length: h }, () => ({ left: w, right: 0 }));
  for (const { y: own, middle, width } of wide) {
    for (let row = Math.max(0, own - near); row <= Math.min(h - 1, own + near); row++) {
      const edge = edges[row]!;
      edge.left = Math.min(edge.left, middle - width / 2);
      edge.right = Math.max(edge.right, middle + width / 2);
    }
  }
  return { path, step, width: Math.min(w, paper * 1.12), edges, tone: median(Array.from({ length: Math.floor(around.length / 97) }, (_, i) => around[i * 97]!).filter((v) => v > threshold)) };
}

/** The same bend in a copy of the picture that is `factor` times as large. */
export function scaleBend({ path, step, width, edges, tone }: Bend, factor: number): Bend {
  return {
    path: path.map(({ x, y, angle }) => ({ x: x * factor, y: y * factor, angle })),
    step: step * factor,
    width: width * factor,
    edges: Array.from({ length: Math.ceil(edges.length * factor) }, (_, i) => edges[Math.min(edges.length - 1, Math.floor(i / factor))]!).map(({ left, right }) => ({ left: left * factor, right: right * factor })),
    tone,
  };
}

/** Draws the paper with its print level and without anything beside it, at `scale` times the size of `image`. */
export function flatten(image: RasterImage, { path, step, width, edges, tone }: Bend, scale: number): RasterImage {
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round((path.length - 1) * step * scale));
  const data = new Uint8ClampedArray(w * h * 4).fill(tone);
  for (let row = 0; row < h; row++) {
    const at = Math.min(path.length - 1.001, row / scale / step);
    const [a, b] = [path[Math.floor(at)]!, path[Math.floor(at) + 1]!];
    const part = at % 1;
    const mix = (from: number, to: number) => from + (to - from) * part;
    const angle = mix(a.angle, b.angle);
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const [cx, cy] = [mix(a.x, b.x), mix(a.y, b.y)];
    for (let column = 0; column < w; column++) {
      const t = (column - w / 2) / scale;
      const o = (row * w + column) * 4;
      data[o + 3] = 255;
      const x = cx + t * cos;
      const y = cy + t * sin;
      if (x < 0 || y < 0 || x >= image.width - 1 || y >= image.height - 1) continue;
      const edge = edges[Math.min(edges.length - 1, Math.round(y))]!;
      if (x < edge.left || x > edge.right) continue;
      const [x0, y0] = [Math.floor(x), Math.floor(y)];
      const [fx, fy] = [x - x0, y - y0];
      const i = (y0 * image.width + x0) * 4;
      const below = i + image.width * 4;
      for (let c = 0; c < 3; c++) {
        data[o + c] = (image.data[i + c]! * (1 - fx) + image.data[i + 4 + c]! * fx) * (1 - fy) + (image.data[below + c]! * (1 - fx) + image.data[below + 4 + c]! * fx) * fy;
      }
    }
  }
  return { width: w, height: h, data };
}
