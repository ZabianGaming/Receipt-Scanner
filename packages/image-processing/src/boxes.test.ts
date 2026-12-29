import { describe, expect, test } from 'vitest';
import { invertBoxes } from './boxes.ts';
import type { RasterImage } from './raster.ts';

const W = 600;
const H = 300;

function picture(tone: (x: number, y: number) => number): RasterImage {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.fill(tone(x, y), (y * W + x) * 4, (y * W + x) * 4 + 3);
  return { width: W, height: H, data };
}
const at = (img: RasterImage, x: number, y: number) => img.data[(y * W + x) * 4]!;

/** Strokes 3 pixels wide in every 13, over the full height of the box, as digits that cut it into pieces. */
const isStroke = (x: number) => x > 300 && x < 420 && x % 13 < 3;
const isBox = (x: number, y: number, slope = 0) => x >= 200 && x < 440 && y >= 150 + slope * x && y < 174 + slope * x;

describe('white print on a black box', () => {
  test.each([0, 0.01, -0.01])('becomes black print on white (slope %d)', (slope) => {
    const out = invertBoxes(picture((x, y) => (isBox(x, y, slope) && !isStroke(x) ? 15 : 230)));
    const y = 162 + Math.round(slope * 320);
    expect(at(out, 250, y)).toBe(230);
    expect(at(out, 313, y)).toBe(0);
    expect(at(out, 319, y)).toBe(230);
    // No frame is left that could be read as a character.
    for (let row = 140; row < 190; row++) expect(at(out, 250, row)).toBeGreaterThan(200);
  });

  test('is found when a bright photo makes the print wide', () => {
    const isWide = (x: number, y: number) => x > 210 && x < 430 && x % 13 < (y > 157 && y < 165 ? 7 : 4);
    const out = invertBoxes(picture((x, y) => (isBox(x, y) && !isWide(x, y) ? 15 : 230)));
    expect(at(out, 313, 162)).toBe(0);
    expect(at(out, 320, 162)).toBe(230);
  });

  test('is found when a pen line connects it with the print around it', () => {
    const isPen = (x: number, y: number) => y > 20 && y < 290 && Math.abs(x - 170 - y / 4) < 12;
    const out = invertBoxes(picture((x, y) => ((isBox(x, y) && !isStroke(x)) || isPen(x, y) ? 15 : 230)));
    expect(at(out, 313, 162)).toBe(0);
    expect(at(out, 319, 162)).toBe(230);
    // The line itself is left as it is.
    expect(at(out, 180, 40)).toBe(15);
  });

  test.each([
    ['dark print', (x: number, y: number) => isBox(x, y) && x % 13 < 6],
    ['a bar without print', (x: number, y: number) => isBox(x, y)],
    ['a thin line', (x: number, y: number) => y >= 150 && y < 154],
    ['a large dark area', (_x: number, y: number) => y > 180],
  ])('leaves %s alone', (_name, isDark) => {
    const img = picture((x, y) => (isDark(x, y) ? 15 : 230));
    expect(invertBoxes(img).data).toEqual(img.data);
  });

  test('is left alone in the logo', () => {
    const img = picture((x, y) => (isBox(x, y) && !isStroke(x) ? 15 : 230));
    expect(invertBoxes(img, 200).data).toEqual(img.data);
  });
});
