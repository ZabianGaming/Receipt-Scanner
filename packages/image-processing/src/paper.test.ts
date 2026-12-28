import { describe, expect, test } from 'vitest';
import { findPaperShape, findReceiptBounds } from './archive.ts';
import type { RasterImage } from './raster.ts';

/** A repeatable stand-in for chance. */
function noise(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

type Color = [number, number, number];
const W = 600;
const H = 800;

function picture(color: (x: number, y: number) => Color): RasterImage {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set([...color(x, y), 255], (y * W + x) * 4);
  return { width: W, height: H, data };
}

/** Beige stone with dark and light specks, on average as bright as the paper. */
function stone(): (x: number, y: number) => Color {
  const next = noise(7);
  const specks = Array.from({ length: (W / 5) * (H / 5) }, () => (next() - 0.5) * 120);
  return (x, y) => {
    const v = 170 + specks[Math.floor(y / 5) * (W / 5) + Math.floor(x / 5)]!;
    return [v + 18, v, v - 28];
  };
}

/** Gray paper, 180 by 600, with printed lines, turned around the middle of the picture. */
function paper(degrees: number, under: (x: number, y: number) => Color, light = (_x: number, _y: number): Color => [178, 176, 174]) {
  const angle = (-degrees * Math.PI) / 180;
  return picture((x, y) => {
    const [dx, dy] = [x - W / 2, y - H / 2];
    const px = dx * Math.cos(angle) - dy * Math.sin(angle);
    const py = dx * Math.sin(angle) + dy * Math.cos(angle);
    if (Math.abs(px) > 90 || Math.abs(py) > 300) return under(x, y);
    return Math.abs(px) < 75 && (((py % 16) + 16) % 16) < 5 && Math.floor(px / 4) % 2 ? [40, 40, 40] : light(x, y);
  });
}

describe('paper on a busy background of the same brightness', () => {
  test.each([0, 8, -20])('is found when turned by %i degrees', (degrees) => {
    const img = paper(degrees, stone());
    const { box } = findReceiptBounds(img)!;
    const angle = Math.abs((degrees * Math.PI) / 180);
    const width = 180 * Math.cos(angle) + 600 * Math.sin(angle);
    const height = 600 * Math.cos(angle) + 180 * Math.sin(angle);
    expect(Math.abs(box.width - width)).toBeLessThan(40);
    expect(Math.abs(box.height - height)).toBeLessThan(40);
    const shape = findPaperShape(img, box)!;
    expect(Math.abs((shape.tilt * 180) / Math.PI - degrees)).toBeLessThan(1);
    // The outline stays on the paper, or background beside it would be read as letters.
    const turned = shape.outline.map(([x, y]) => (x - W / 2) * Math.cos(shape.tilt) + (y - H / 2) * Math.sin(shape.tilt));
    expect(Math.max(...turned.map(Math.abs))).toBeLessThan(94);
    expect(Math.min(...turned.map(Math.abs))).toBeGreaterThan(75);
  });

  test('is not cut where the light changes color across it', () => {
    const fade = (x: number): Color => [190, 180, 190 - (x / W) * 110];
    expect(findReceiptBounds(picture((x) => fade(x)))).toBeNull();
  });

  test('is not guessed when there is none', () => {
    expect(findReceiptBounds(picture(stone()))).toBeNull();
  });

  test('has no exact shape when another part was chosen', () => {
    expect(findPaperShape(paper(0, stone()), { x: 210, y: 100, width: 180, height: 200 })).toBeNull();
  });
});
