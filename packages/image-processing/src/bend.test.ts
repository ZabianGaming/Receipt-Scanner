import { describe, expect, test } from 'vitest';
import { findBend, flatten, scaleBend } from './bend.ts';
import type { RasterImage } from './raster.ts';

/** White paper on dark cloth, with dashes for words. `slope` gives the angle of the print at each height. */
function photo(slope: (y: number) => number): RasterImage {
  const [width, height] = [420, 900];
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const across = x - 210;
      const along = y - across * Math.tan(slope(y));
      const onPaper = Math.abs(across) < 140 && y > 20 && y < 880;
      const isInk = Math.abs(across) < 115 && ((along % 18) + 18) % 18 < 6 && (x * 7 + Math.floor(along / 18) * 13) % 11 < 7;
      data.fill(onPaper ? (isInk ? 60 : 225) : 35, (y * width + x) * 4, (y * width + x) * 4 + 3);
      data[(y * width + x) * 4 + 3] = 255;
    }
  }
  return { width, height, data };
}
const degrees = (value: number) => (value * Math.PI) / 180;
const slopesOf = (image: RasterImage) => findBend(image)!.path.map(({ angle }) => (angle * 180) / Math.PI);

describe('findBend', () => {
  test('leaves level print and empty pictures alone', () => {
    expect(findBend(photo(() => 0))).toBeNull();
    expect(findBend({ width: 300, height: 600, data: new Uint8ClampedArray(300 * 600 * 4).fill(200) })).toBeNull();
  });

  test('measures slanted print', () => {
    const slopes = slopesOf(photo(() => degrees(-6)));
    const middle = slopes.slice(Math.floor(slopes.length * 0.1), Math.floor(slopes.length * 0.9));
    for (const slope of middle) expect(Math.abs(slope + 6)).toBeLessThan(1);
  });

  test('follows print that turns further down', () => {
    const slopes = slopesOf(photo((y) => degrees(y < 450 ? 0 : (y - 450) / 40)));
    expect(Math.abs(slopes[Math.floor(slopes.length * 0.25)]!)).toBeLessThan(1);
    expect(slopes[Math.floor(slopes.length * 0.85)]!).toBeGreaterThan(5);
  });
});

test('the flattened paper has level print and nothing around it', () => {
  const image = photo(() => degrees(-6));
  const bend = findBend(image)!;
  const flat = flatten(image, scaleBend(scaleBend(bend, 2), 0.5), 1);
  expect(findBend(flat)).toBeNull();
  for (let y = 100; y < 700; y += 50) expect(flat.data[(y * flat.width + 1) * 4]).toBeGreaterThan(150);
});
