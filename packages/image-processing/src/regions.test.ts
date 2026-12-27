import { describe, expect, test } from 'vitest';
import { findReceiptRegions, splitHeight, type CropBox } from './archive.ts';

/** A dark frame with white rectangles. */
function scan(width: number, height: number, papers: CropBox[]) {
  const data = new Uint8ClampedArray(width * height * 4).fill(30);
  for (const p of papers) for (let y = p.y; y < p.y + p.height; y++) data.fill(240, (y * width + p.x) * 4, (y * width + p.x + p.width) * 4);
  return { width, height, data };
}
const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const contains = (outer: CropBox, inner: CropBox) =>
  outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.width >= inner.x + inner.width && outer.y + outer.height >= inner.y + inner.height;

describe('findReceiptRegions', () => {
  test('separates receipts and lists them left to right, then down', () => {
    const papers = [box(20, 24, 80, 160), box(130, 10, 70, 180), box(30, 240, 150, 50)];
    const found = findReceiptRegions(scan(220, 300, papers));
    expect(found).toHaveLength(3);
    papers.forEach((paper, i) => expect(contains(found[i]!, paper), `receipt ${i}`).toBe(true));
  });

  test('one receipt, a blank frame and small scraps are not several receipts', () => {
    expect(findReceiptRegions(scan(200, 300, [box(50, 50, 100, 200)]))).toEqual([]);
    expect(findReceiptRegions(scan(200, 300, []))).toEqual([]);
    expect(findReceiptRegions(scan(200, 300, [box(50, 50, 100, 200), box(5, 5, 26, 26)]))).toEqual([]);
  });

  test('pieces that overlap count as one receipt', () => {
    // An L-shape around a second block: their boxes overlap.
    const papers = [box(20, 20, 20, 200), box(20, 200, 120, 20), box(60, 60, 60, 100)];
    expect(findReceiptRegions(scan(200, 260, papers))).toEqual([]);
  });
});

describe('splitHeight', () => {
  test.each([[100, 100, 10], [101, 100, 10], [3799, 3800, 100], [14_000, 3800, 100], [7500, 3800, 100], [7501, 3800, 100]])(
    '%i px in parts of at most %i with %i overlap', (height, max, overlap) => {
      const parts = splitHeight(height, max, overlap);
      expect(parts[0]!.y).toBe(0);
      expect(parts.at(-1)!.y + parts.at(-1)!.height).toBe(height);
      for (const [i, part] of parts.entries()) {
        expect(part.height).toBeLessThanOrEqual(max);
        if (i) expect(parts[i - 1]!.y + parts[i - 1]!.height - part.y).toBeGreaterThanOrEqual(overlap);
      }
      expect(parts.length).toBe(height <= max ? 1 : Math.ceil((height - overlap) / (max - overlap)));
    });
});
