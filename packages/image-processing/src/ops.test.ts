import { describe, expect, test } from 'vitest';
import { applyVariant, binarizeOtsu, stretchContrast, toGrayscale } from './ops.ts';
import type { RasterImage } from './raster.ts';

function raster(pixels: [number, number, number][], width = pixels.length): RasterImage {
  const data = new Uint8ClampedArray(pixels.length * 4);
  pixels.forEach(([r, g, b], i) => data.set([r, g, b, 255], i * 4));
  return { width, height: pixels.length / width, data };
}
const gray = (img: RasterImage) => Array.from({ length: img.width * img.height }, (_, i) => img.data[i * 4]!);

describe('pixel operations', () => {
  test('grayscale uses Rec. 601 luma', () => {
    const out = toGrayscale(raster([[255, 0, 0], [255, 255, 255]]));
    expect(gray(out)).toEqual([76, 255]);
    expect(out.data[3]).toBe(255);
    expect(out.data[1]).toBe(76);
  });

  test('contrast stretch maps the percentile range to 0..255', () => {
    const values = Array.from({ length: 51 }, (_, i) => 100 + i);
    const out = gray(stretchContrast(raster(values.map((v) => [v, v, v]))));
    expect(Math.min(...out)).toBe(0);
    expect(Math.max(...out)).toBe(255);
  });

  test('contrast stretch leaves a flat image unchanged', () => {
    expect(gray(stretchContrast(raster([[90, 90, 90], [90, 90, 90]])))).toEqual([90, 90]);
  });

  test('otsu binarizes a bimodal image between its modes', () => {
    const pixels: [number, number, number][] = [
      ...Array.from({ length: 10 }, () => [40, 40, 40] as [number, number, number]),
      ...Array.from({ length: 10 }, () => [200, 200, 200] as [number, number, number]),
    ];
    const out = gray(binarizeOtsu(raster(pixels)));
    expect(new Set(out)).toEqual(new Set([0, 255]));
    expect(out.slice(0, 10).every((v) => v === 0)).toBe(true);
    expect(out.slice(10).every((v) => v === 255)).toBe(true);
  });

  test('variant "none" returns the input untouched', () => {
    const img = raster([[1, 2, 3]]);
    expect(applyVariant(img, 'none')).toBe(img);
  });

  test('operations never mutate their input', () => {
    const img = raster([[255, 0, 0]]);
    applyVariant(img, 'otsu');
    expect(Array.from(img.data)).toEqual([255, 0, 0, 255]);
  });
});
