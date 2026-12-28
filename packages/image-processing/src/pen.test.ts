import { expect, test } from 'vitest';
import { removePen } from './pen.ts';
import type { RasterImage } from './raster.ts';

const W = 400;
const H = 300;
type Color = [number, number, number];
const PAPER: Color = [205, 215, 225];
const PRINT: Color = [40, 38, 42];
const PEN: Color = [130, 25, 35];

function picture(tone: (x: number, y: number) => Color): RasterImage {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set(tone(x, y), (y * W + x) * 4);
  return { width: W, height: H, data };
}
const at = (img: RasterImage, x: number, y: number) => [...img.data.slice((y * W + x) * 4, (y * W + x) * 4 + 3)];
const isStroke = (x: number, y: number) => y > 80 && y < 260 && Math.abs(x - 100 - y / 2) < 3;
const isPrint = (x: number, y: number) => y > 150 && y < 165 && x % 12 < 3;

test('a pen line is removed and the print it crosses stays', () => {
  const out = removePen(picture((x, y) => (isPrint(x, y) ? PRINT : isStroke(x, y) ? PEN : PAPER)));
  for (let y = 85; y < 250; y += 7) for (let x = 90; x < 240; x++) expect(at(out, x, y)).toEqual(isPrint(x, y) ? PRINT : PAPER);
});

test.each<[string, (x: number, y: number) => Color]>([
  ['small colored print', (x, y) => (y > 150 && y < 165 && x % 12 < 3 ? PEN : PAPER)],
  ['a colored label', (x, y) => (x > 100 && x < 200 && y > 100 && y < 160 ? PEN : PAPER)],
  ['a black line', (x, y) => (isStroke(x, y) ? PRINT : PAPER)],
])('%s is left alone', (_name, tone) => {
  const img = picture(tone);
  expect(removePen(img).data).toEqual(img.data);
});

test('nothing in the logo is changed', () => {
  const img = picture((x, y) => (isStroke(x, y) ? PEN : PAPER));
  expect(removePen(img, 280).data).toEqual(img.data);
});
