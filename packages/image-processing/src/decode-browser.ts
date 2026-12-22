import type { PreparedReceiptImage } from '@receipts/ocr-core';
import { computeTargetSize, IMAGE_LIMITS, type ImageLimits } from './limits.ts';
import { applyVariant } from './ops.ts';
import type { PreprocessVariant, RasterImage } from './raster.ts';

export class DecodeError extends Error {
  override name = 'DecodeError';
  readonly stage = 'decode' as const;
}

async function loadImage(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Decodes an uploaded image (EXIF orientation applied by the browser) straight to the
 * bounded target size, so a 48 MP photo never needs a full-resolution canvas.
 */
export async function decodeToRaster(file: Blob, limits: ImageLimits = IMAGE_LIMITS): Promise<RasterImage> {
  const mime = file.type || 'unknown type';
  if (file.size > limits.maxBytes) {
    throw new DecodeError(`Image is too large (${Math.round(file.size / 1048576)} MB; limit ${limits.maxBytes / 1048576} MB)`);
  }
  let img: HTMLImageElement;
  try {
    img = await loadImage(file);
  } catch {
    throw new DecodeError(`Unsupported or unreadable image (${mime})`);
  }
  if (!img.naturalWidth || !img.naturalHeight) throw new DecodeError(`Unsupported or unreadable image (${mime})`);
  const { width, height } = computeTargetSize(img.naturalWidth, img.naturalHeight, limits);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new DecodeError('Canvas is unavailable on this device');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);
  const data = ctx.getImageData(0, 0, width, height).data;
  canvas.width = 0;
  canvas.height = 0;
  return { width, height, data };
}

export async function encodePng(img: RasterImage): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is unavailable on this device');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  canvas.width = 0;
  canvas.height = 0;
  if (!blob) throw new Error('PNG encoding failed');
  return blob;
}

/** Original → bounded, preprocessed PNG derivative. The original blob is never modified. */
export async function prepareForOcr(
  file: Blob,
  variant: PreprocessVariant,
  pageIndex = 0,
): Promise<PreparedReceiptImage & { decoded: { width: number; height: number }; decodeMs: number; preprocessMs: number }> {
  const t0 = performance.now();
  const raster = await decodeToRaster(file);
  const t1 = performance.now();
  const processed = applyVariant(raster, variant);
  const data = await encodePng(processed);
  const t2 = performance.now();
  return {
    pageIndex,
    width: processed.width,
    height: processed.height,
    data,
    decoded: { width: raster.width, height: raster.height },
    decodeMs: t1 - t0,
    preprocessMs: t2 - t1,
  };
}
