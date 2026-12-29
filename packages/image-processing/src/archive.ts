import { areasOf, blur, findSheet, otsu, shapeOf, solidity, type CellBox, type Point } from './paper.ts';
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
/** Bright paper is at least this solid. Print, folds and a finger over the edge take some away. */
const SHEET_SOLIDITY = 0.8;
/** Least difference in color between paper and background, of 255. */
const MIN_COLOR_GAP = 14;
/** Bright regions smaller than this fraction of the frame are ignored as specks. */
const MIN_REGION = 0.01;
/** A detected area wider and taller than this fraction of the frame is not worth cropping. */
const NO_CROP_FRACTION = 0.9;

interface Cells {
  w: number;
  h: number;
  step: number;
  luma: Float32Array;
  /** How colorless each cell is, 0 to 255. Paper is close to white or gray, even in warm light. */
  plain: Float32Array;
}

function downsample(img: RasterImage): Cells {
  const step = Math.max(1, Math.ceil(Math.max(img.width, img.height) / DETECT_LONG_SIDE));
  const w = Math.ceil(img.width / step);
  const h = Math.ceil(img.height / step);
  const sums = { red: new Float32Array(w * h), blue: new Float32Array(w * h), luma: new Float32Array(w * h) };
  const count = new Uint32Array(w * h);
  const d = img.data;
  for (let y = 0; y < img.height; y++) {
    const row = Math.floor(y / step) * w;
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      const cell = row + Math.floor(x / step);
      sums.luma[cell]! += 0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!;
      sums.red[cell]! += d[i]!;
      sums.blue[cell]! += d[i + 2]!;
      count[cell]! += 1;
    }
  }
  const mean = (sum: Float32Array) => sum.map((v, c) => v / count[c]!);
  const luma = mean(sums.luma);
  const plain = sums.red.map((red, c) => 255 - Math.min(255, (Math.abs(red - sums.blue[c]!) / count[c]! / Math.max(32, luma[c]!)) * 255));
  return { w, h, step, luma, plain };
}

/** Every sizeable area brighter than the background. `sheets` are those with the shape of a sheet, unlike patches of a carpet. */
function brightAreas({ w, h, luma }: Cells, threshold: number): { all: CellBox[]; sheets: CellBox[] } {
  const areas = areasOf(Uint8Array.from(luma, (v) => (v > threshold ? 1 : 0)), w, h, MIN_REGION * w * h);
  return { all: areas.map((area) => area.box), sheets: areas.filter((area) => solidity(area, w) >= SHEET_SOLIDITY).map((area) => area.box) };
}

const union = (a: CellBox, b: CellBox): CellBox => ({
  x0: Math.min(a.x0, b.x0),
  y0: Math.min(a.y0, b.y0),
  x1: Math.max(a.x1, b.x1),
  y1: Math.max(a.y1, b.y1),
});

/** A separate receipt covers at least this much of a scan; smaller pieces belong to a neighbor. */
const MIN_RECEIPT = 0.03;
const boxSize = (box: CellBox) => (box.x1 - box.x0 + 1) * (box.y1 - box.y0 + 1);

const fillsFrame = (box: CellBox, { w, h }: Cells) => box.x1 - box.x0 + 1 >= NO_CROP_FRACTION * w && box.y1 - box.y0 + 1 >= NO_CROP_FRACTION * h;

const findColorless = ({ w, h, plain }: Cells) => findSheet(blur({ w, h, values: plain }, 2), MIN_COLOR_GAP);

export interface PaperShape {
  outline: Point[];
  /** How far it is turned, in radians. */
  tilt: number;
  /** Brightness of blank paper, 0 to 255. */
  tone: number;
}

/** The share of two boxes that they have in common. */
function overlap(a: CropBox, b: CropBox): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (width <= 0 || height <= 0) return 0;
  return (width * height) / (a.width * a.height + b.width * b.height - width * height);
}
const SAME_BOX = 0.75;

/** The exact shape of the sheet in `crop`, to read it without its surroundings. Null when that isn't certain, or when the crop is another part. */
export function findPaperShape(img: RasterImage, crop: CropBox): PaperShape | null {
  const cells = downsample(img);
  const { w, h, step, luma } = cells;
  const [sheet] = [findSheet({ w, h, values: luma }, MIN_CONTRAST), findColorless(cells)]
    .filter((found) => found !== null)
    .map((area) => ({ area, match: overlap(padBox(toPixels(area.box, step, img), img.width, img.height), crop) }))
    .filter(({ match }) => match >= SAME_BOX)
    .sort((a, b) => b.match - a.match)
    .map(({ area }) => area);
  if (!sheet || fillsFrame(sheet.box, cells)) return null;
  const { outline, tilt } = shapeOf(sheet, w, h);
  const tones = sheet.cells.map((c) => luma[c]!).sort((a, b) => a - b);
  return {
    outline: outline.map(([x, y]) => [x * step, y * step]),
    tilt,
    tone: tones[Math.floor(tones.length * 0.75)]!,
  };
}

/**
 * Finds the paper in a photo or scan: the bounding box of every sizeable region brighter
 * than the background. Several receipts on one scan are all included. When brightness gives no
 * clean shape, the paper is told apart by its lack of color. Returns null when
 * the paper can't be told from the background, or already fills the frame; callers then
 * keep the full image rather than risk cutting content off.
 */
export function findReceiptBounds(img: RasterImage): { box: CropBox; confidence: number } | null {
  const cells = downsample(img);
  const { threshold, lowMean, highMean } = otsu(cells.luma);
  const contrast = highMean - lowMean;
  const { all, sheets } = contrast < MIN_CONTRAST ? { all: [], sheets: [] } : brightAreas(cells, threshold);
  const bright = all.length ? all.reduce(union) : null;
  if (!bright || sheets.length < all.length) {
    // Bright patches around the paper, or touching it, are left out. Other receipts are not.
    const paper = findSheet({ w: cells.w, h: cells.h, values: cells.luma }, MIN_CONTRAST);
    if (paper && !fillsFrame(paper.box, cells)) {
      const others = sheets.filter((box) => boxSize(box) >= MIN_RECEIPT * cells.w * cells.h);
      return { box: toPixels([paper.box, ...others].reduce(union), cells.step, img), confidence: 0.7 };
    }
    // A stone counter or a cloth can be as bright as the paper.
    const sheet = findColorless(cells);
    if (sheet) return fillsFrame(sheet.box, cells) ? null : { box: toPixels(sheet.box, cells.step, img), confidence: 0.5 };
  }
  if (!bright || fillsFrame(bright, cells)) return null;
  return { box: toPixels(bright, cells.step, img), confidence: Math.min(1, contrast / 128) };
}

/** Edge cells mix paper and background, so widen by one cell to never cut into the paper. */
function toPixels(box: CellBox, step: number, img: RasterImage): CropBox {
  const x = Math.max(0, (box.x0 - 1) * step);
  const y = Math.max(0, (box.y0 - 1) * step);
  return { x, y, width: Math.min(img.width, (box.x1 + 2) * step) - x, height: Math.min(img.height, (box.y1 + 2) * step) - y };
}

/**
 * The separate receipts on one flatbed scan or photo, in reading order. Overlapping areas count
 * as one receipt. Returns an empty list unless at least two receipts are clearly apart.
 */
export function findReceiptRegions(img: RasterImage): CropBox[] {
  const cells = downsample(img);
  const { threshold, lowMean, highMean } = otsu(cells.luma);
  if (highMean - lowMean < MIN_CONTRAST) return [];
  const boxes: CellBox[] = [];
  for (let box of brightAreas(cells, threshold).sheets) {
    for (let i = boxes.length - 1; i >= 0; i--) {
      const other = boxes[i]!;
      if (box.x0 > other.x1 || box.x1 < other.x0 || box.y0 > other.y1 || box.y1 < other.y0) continue;
      box = union(box, other);
      boxes.splice(i, 1);
      i = boxes.length;
    }
    boxes.push(box);
  }
  const receipts = boxes.filter((box) => boxSize(box) >= MIN_RECEIPT * cells.w * cells.h);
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
