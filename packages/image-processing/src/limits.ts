/**
 * Starting bounds for decoded receipt images. iOS Safari caps canvas area
 * (historically ~16.7 MP) and memory; the Phase 0 report confirms or revises these.
 */
export const IMAGE_LIMITS = { maxLongSide: 4096, maxPixels: 16_000_000, maxBytes: 25 * 1024 * 1024 };

export type ImageLimits = typeof IMAGE_LIMITS;

/** Never upscales; keeps aspect ratio; satisfies the long-side and pixel-count limits. */
export function computeTargetSize(
  w: number,
  h: number,
  limits: ImageLimits = IMAGE_LIMITS,
): { width: number; height: number; scale: number } {
  const scale = Math.min(1, limits.maxLongSide / Math.max(w, h), Math.sqrt(limits.maxPixels / (w * h)));
  if (scale === 1) return { width: w, height: h, scale };
  return { width: Math.max(1, Math.floor(w * scale)), height: Math.max(1, Math.floor(h * scale)), scale };
}
