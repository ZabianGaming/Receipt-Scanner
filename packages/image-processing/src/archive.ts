import type { RasterImage } from './raster.ts';

/**
 * Settings for the stored archive copy (ADR 0004). The archive keeps a receipt readable
 * at roughly 300–380 DPI across an 80 mm roll, while the full-resolution original is
 * used only on the device for OCR and then discarded.
 */
export const ARCHIVE_SETTINGS = {
  /** Pixels across the receipt's short side (its printed width). */
  targetWidth: 1100,
  jpegQuality: 0.85,
  /**
   * Store grayscale. In the desktop lab run, color JPEG artifacts around small digits caused
   * OCR misreads (12/16 synthetic receipts fully right vs 16/16 for the PNG originals);
   * grayscale at the same quality gave 15/16 and smaller files. Quality 0.9 was not better
   * (14/16): the synthetic text (~16 px per character) is below the archive target
   * (~24 px), where single reads flip on small encoding changes. See ADR 0004.
   */
  grayscale: true,
  /** Padding added on each side of a detected receipt, as a fraction of its size. */
  padFraction: 0.04,
  /** Tallest stored picture. A longer receipt is stored as several overlapping parts. */
  maxPartHeight: 3800,
  partOverlap: 100,
  /** Canvas-area ceiling (iOS Safari). Longer receipts are scaled down to fit. */
  maxPixels: 16_000_000,
};

export type ArchiveSettings = typeof ARCHIVE_SETTINGS;

export interface CropBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Detection runs on a copy whose long side is at most this many pixels. */
const DETECT_LONG_SIDE = 256;
/** Minimum brightness gap between paper and background for a confident detection. */
const MIN_CONTRAST = 40;
/** Bright regions smaller than this fraction of the frame are ignored as specks. */
const MIN_REGION = 0.01;
/** A detected area wider and taller than this fraction of the frame is not worth cropping. */
const NO_CROP_FRACTION = 0.9;

function downsampleLuma(img: RasterImage): { w: number; h: number; step: number; luma: Float32Array } {
  const step = Math.max(1, Math.ceil(Math.max(img.width, img.height) / DETECT_LONG_SIDE));
  const w = Math.ceil(img.width / step);
  const h = Math.ceil(img.height / step);
  const luma = new Float32Array(w * h);
  const count = new Uint32Array(w * h);
  const d = img.data;
  for (let y = 0; y < img.height; y++) {
    const row = Math.floor(y / step) * w;
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      const cell = row + Math.floor(x / step);
      luma[cell]! += 0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!;
      count[cell]! += 1;
    }
  }
  for (let c = 0; c < luma.length; c++) luma[c]! /= count[c]!;
  return { w, h, step, luma };
}

/** Otsu threshold plus the mean brightness of the dark and light classes. */
function otsu(values: Float32Array): { threshold: number; darkMean: number; lightMean: number } {
  const hist = new Float64Array(256);
  for (const v of values) hist[Math.min(255, Math.round(v))]! += 1;
  const n = values.length;
  let sumAll = 0;
  for (let v = 0; v < 256; v++) sumAll += v * hist[v]!;
  let sumB = 0;
  let wB = 0;
  let best = -1;
  let result = { threshold: 127, darkMean: 0, lightMean: 0 };
  for (let t = 0; t < 256; t++) {
    wB += hist[t]!;
    if (wB === 0) continue;
    const wF = n - wB;
    if (wF === 0) break;
    sumB += t * hist[t]!;
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      result = { threshold: t, darkMean: mB, lightMean: mF };
    }
  }
  return result;
}

interface CellBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Bounding boxes of every sizeable area brighter than the background, in detection cells. */
function brightAreas({ w, h, luma }: ReturnType<typeof downsampleLuma>, threshold: number): CellBox[] {
  const mask = new Uint8Array(w * h);
  for (let c = 0; c < mask.length; c++) mask[c] = luma[c]! > threshold ? 1 : 0;
  const areas: CellBox[] = [];
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    let area = 0;
    const box = { x0: w, y0: h, x1: -1, y1: -1 };
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const c = stack.pop()!;
      const x = c % w;
      const y = (c - x) / w;
      area += 1;
      if (x < box.x0) box.x0 = x;
      if (x > box.x1) box.x1 = x;
      if (y < box.y0) box.y0 = y;
      if (y > box.y1) box.y1 = y;
      const next = [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, y > 0 ? c - w : -1, y < h - 1 ? c + w : -1];
      for (const nb of next) {
        if (nb >= 0 && mask[nb] && !seen[nb]) {
          seen[nb] = 1;
          stack.push(nb);
        }
      }
    }
    if (area >= MIN_REGION * w * h) areas.push(box);
  }
  return areas;
}

const union = (a: CellBox, b: CellBox): CellBox => ({
  x0: Math.min(a.x0, b.x0),
  y0: Math.min(a.y0, b.y0),
  x1: Math.max(a.x1, b.x1),
  y1: Math.max(a.y1, b.y1),
});

/**
 * Finds the paper in a photo or scan: the bounding box of every sizeable region brighter
 * than the background. Several receipts on one scan are all included. Returns null when
 * the paper can't be told from the background, or already fills the frame; callers then
 * keep the full image rather than risk cutting content off.
 */
export function findReceiptBounds(img: RasterImage): { box: CropBox; confidence: number } | null {
  const cells = downsampleLuma(img);
  const { threshold, darkMean, lightMean } = otsu(cells.luma);
  if (lightMean - darkMean < MIN_CONTRAST) return null;
  const areas = brightAreas(cells, threshold);
  if (!areas.length) return null;
  const all = areas.reduce(union);
  if (all.x1 - all.x0 + 1 >= NO_CROP_FRACTION * cells.w && all.y1 - all.y0 + 1 >= NO_CROP_FRACTION * cells.h) return null;
  return { box: toPixels(all, cells.step, img), confidence: Math.min(1, (lightMean - darkMean) / 128) };
}

/** Edge cells mix paper and background, so widen by one cell to never cut into the paper. */
function toPixels(box: CellBox, step: number, img: RasterImage): CropBox {
  const x = Math.max(0, (box.x0 - 1) * step);
  const y = Math.max(0, (box.y0 - 1) * step);
  return { x, y, width: Math.min(img.width, (box.x1 + 2) * step) - x, height: Math.min(img.height, (box.y1 + 2) * step) - y };
}

/** A separate receipt covers at least this much of a scan; smaller pieces belong to a neighbor. */
const MIN_RECEIPT = 0.03;

/**
 * The separate receipts on one flatbed scan or photo, in reading order. Overlapping areas count
 * as one receipt. Returns an empty list unless at least two receipts are clearly apart.
 */
export function findReceiptRegions(img: RasterImage): CropBox[] {
  const cells = downsampleLuma(img);
  const { threshold, darkMean, lightMean } = otsu(cells.luma);
  if (lightMean - darkMean < MIN_CONTRAST) return [];
  const boxes: CellBox[] = [];
  for (let box of brightAreas(cells, threshold)) {
    for (let i = boxes.length - 1; i >= 0; i--) {
      const other = boxes[i]!;
      if (box.x0 > other.x1 || box.x1 < other.x0 || box.y0 > other.y1 || box.y1 < other.y0) continue;
      box = union(box, other);
      boxes.splice(i, 1);
      i = boxes.length;
    }
    boxes.push(box);
  }
  const receipts = boxes.filter((b) => (b.x1 - b.x0 + 1) * (b.y1 - b.y0 + 1) >= MIN_RECEIPT * cells.w * cells.h);
  if (receipts.length < 2) return [];
  const row = cells.h / 4;
  receipts.sort((a, b) => (Math.abs(a.y0 - b.y0) > row ? a.y0 - b.y0 : a.x0 - b.x0));
  return receipts.map((box) => toPixels(box, cells.step, img));
}

/** Grows a box by `fraction` of its own size on each side, clamped to the image. */
export function padBox(box: CropBox, imgWidth: number, imgHeight: number, fraction = ARCHIVE_SETTINGS.padFraction): CropBox {
  const px = Math.round(box.width * fraction);
  const py = Math.round(box.height * fraction);
  const x = Math.max(0, box.x - px);
  const y = Math.max(0, box.y - py);
  const right = Math.min(imgWidth, box.x + box.width + px);
  const bottom = Math.min(imgHeight, box.y + box.height + py);
  return { x, y, width: right - x, height: bottom - y };
}

/**
 * Archive size: the short side (the receipt's printed width) becomes `targetWidth`; the
 * length follows, so long receipts keep the same detail. Never upscales. `capped` means
 * the canvas-area ceiling forced a smaller scale.
 */
export function archiveTargetSize(
  width: number,
  height: number,
  settings: ArchiveSettings = ARCHIVE_SETTINGS,
): { width: number; height: number; scale: number; capped: boolean } {
  const byWidth = Math.min(1, settings.targetWidth / Math.min(width, height));
  const byArea = Math.sqrt(settings.maxPixels / (width * height));
  const scale = Math.min(byWidth, byArea);
  const capped = byArea < byWidth;
  if (scale === 1) return { width, height, scale, capped: false };
  // Round normally, but floor under the area cap so the result never exceeds it.
  const fit = capped ? Math.floor : Math.round;
  return { width: Math.max(1, fit(width * scale)), height: Math.max(1, fit(height * scale)), scale, capped };
}

export interface Strip {
  y: number;
  height: number;
}

/** Cuts a tall image into overlapping strips so that no canvas has to hold all of it. */
export function splitHeight(height: number, maxHeight: number, overlap: number): Strip[] {
  if (height <= maxHeight) return [{ y: 0, height }];
  const count = Math.ceil((height - overlap) / (maxHeight - overlap));
  const size = Math.ceil((height + overlap * (count - 1)) / count);
  return Array.from({ length: count }, (_, i) => {
    const y = i * (size - overlap);
    return { y, height: Math.min(size, height - y) };
  });
}
