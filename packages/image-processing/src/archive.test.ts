import { describe, expect, test } from 'vitest';
import { ARCHIVE_SETTINGS, archiveTargetSize, findReceiptBounds, padBox } from './archive.ts';
import type { RasterImage } from './raster.ts';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  v: number;
}

/** Gray raster with a background value and filled rectangles drawn in order. */
function raster(width: number, height: number, bg: number, rects: Rect[] = []): RasterImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let v = bg;
      for (const r of rects) if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) v = r.v;
      const i = (y * width + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

/** Dark "text" bars inside a receipt rectangle, like printed lines. */
function textLines(r: Rect, every = 12): Rect[] {
  const out: Rect[] = [];
  for (let y = r.y + 10; y < r.y + r.h - 10; y += every) out.push({ x: r.x + 10, y, w: r.w - 20, h: 4, v: 30 });
  return out;
}

describe('findReceiptBounds', () => {
  test('finds a light receipt on a dark background', () => {
    const receipt = { x: 200, y: 60, w: 300, h: 800, v: 235 };
    const found = findReceiptBounds(raster(800, 1000, 40, [receipt, ...textLines(receipt)]));
    expect(found).not.toBeNull();
    const b = found!.box;
    // Detection runs on a downsampled copy, so edges are accurate to a few pixels.
    expect(Math.abs(b.x - 200)).toBeLessThanOrEqual(6);
    expect(Math.abs(b.y - 60)).toBeLessThanOrEqual(6);
    expect(Math.abs(b.x + b.width - 500)).toBeLessThanOrEqual(6);
    expect(Math.abs(b.y + b.height - 860)).toBeLessThanOrEqual(6);
  });

  test('never cuts into the receipt: the box contains every receipt pixel', () => {
    const receipt = { x: 123, y: 77, w: 311, h: 701, v: 230 };
    const b = findReceiptBounds(raster(777, 999, 50, [receipt]))!.box;
    expect(b.x).toBeLessThanOrEqual(123);
    expect(b.y).toBeLessThanOrEqual(77);
    expect(b.x + b.width).toBeGreaterThanOrEqual(434);
    expect(b.y + b.height).toBeGreaterThanOrEqual(778);
  });

  test('covers every receipt when a scan holds several', () => {
    const a = { x: 50, y: 50, w: 200, h: 600, v: 235 };
    const c = { x: 400, y: 100, w: 220, h: 700, v: 235 };
    const b = findReceiptBounds(raster(800, 1000, 40, [a, c]))!.box;
    expect(b.x).toBeLessThanOrEqual(50);
    expect(b.y).toBeLessThanOrEqual(50);
    expect(b.x + b.width).toBeGreaterThanOrEqual(620);
    expect(b.y + b.height).toBeGreaterThanOrEqual(800);
  });

  test('ignores small bright specks on the background', () => {
    const receipt = { x: 300, y: 100, w: 200, h: 600, v: 235 };
    const speck = { x: 20, y: 900, w: 6, h: 6, v: 255 };
    const b = findReceiptBounds(raster(800, 1000, 40, [receipt, speck]))!.box;
    expect(b.x).toBeGreaterThan(250);
    expect(b.y + b.height).toBeLessThan(760);
  });

  test('returns null for a low-contrast scan (white receipt on a white lid)', () => {
    const receipt = { x: 200, y: 100, w: 300, h: 700, v: 240 };
    expect(findReceiptBounds(raster(800, 1000, 232, [receipt]))).toBeNull();
  });

  test('returns null when the receipt already fills the frame', () => {
    const frame = { x: 0, y: 0, w: 600, h: 1000, v: 235 };
    expect(findReceiptBounds(raster(600, 1000, 235, textLines(frame)))).toBeNull();
  });
});

describe('padBox', () => {
  test('adds padding proportional to the box and clamps to the image', () => {
    expect(padBox({ x: 100, y: 100, width: 200, height: 1000 }, 1000, 2000, 0.05)).toEqual({
      x: 90,
      y: 50,
      width: 220,
      height: 1100,
    });
    expect(padBox({ x: 5, y: 5, width: 990, height: 1990 }, 1000, 2000, 0.05)).toEqual({
      x: 0,
      y: 0,
      width: 1000,
      height: 2000,
    });
  });
});

describe('archiveTargetSize', () => {
  test('scales the short side (the receipt width) to the target', () => {
    expect(archiveTargetSize(3000, 9000)).toMatchObject({ width: ARCHIVE_SETTINGS.targetWidth, height: 3300, capped: false });
    expect(archiveTargetSize(9000, 3000)).toMatchObject({ width: 3300, height: ARCHIVE_SETTINGS.targetWidth });
  });

  test('never upscales', () => {
    expect(archiveTargetSize(800, 2000)).toEqual({ width: 800, height: 2000, scale: 1, capped: false });
  });

  test('a very long receipt keeps its full length until the pixel cap', () => {
    const long = archiveTargetSize(3000, 30000);
    expect(long).toMatchObject({ width: 1100, height: 11000, capped: false });
    const huge = archiveTargetSize(3000, 60000);
    expect(huge.capped).toBe(true);
    expect(huge.width * huge.height).toBeLessThanOrEqual(ARCHIVE_SETTINGS.maxPixels);
  });
});
