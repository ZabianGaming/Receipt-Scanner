import { describe, expect, test } from 'vitest';
import { computeTargetSize, IMAGE_LIMITS } from './limits.ts';

describe('computeTargetSize', () => {
  test('downscales a 48 MP photo within both limits, keeping aspect', () => {
    const t = computeTargetSize(8064, 6048);
    expect(t.width).toBeLessThanOrEqual(IMAGE_LIMITS.maxLongSide);
    expect(t.width * t.height).toBeLessThanOrEqual(IMAGE_LIMITS.maxPixels);
    expect(Math.abs(t.width / t.height - 8064 / 6048) / (8064 / 6048)).toBeLessThan(0.005);
  });
  test('never upscales', () => {
    expect(computeTargetSize(1000, 3000)).toEqual({ width: 1000, height: 3000, scale: 1 });
  });
  test('caps a very long receipt at the long-side limit', () => {
    const t = computeTargetSize(1200, 14000);
    expect(t.height).toBe(4096);
    expect(t.width).toBe(351);
  });
  test('applies the pixel limit to large squares', () => {
    const t = computeTargetSize(4096, 4096);
    expect(t.width * t.height).toBeLessThanOrEqual(IMAGE_LIMITS.maxPixels);
  });
});
