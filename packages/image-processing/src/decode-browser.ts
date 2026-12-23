import type { PreparedReceiptImage } from '@receipts/ocr-core';
import { ARCHIVE_SETTINGS, archiveTargetSize, findReceiptBounds, padBox, type ArchiveSettings, type CropBox } from './archive.ts';
import { computeTargetSize, IMAGE_LIMITS, type ImageLimits } from './limits.ts';
import { applyVariant, toGrayscale } from './ops.ts';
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
export async function decodeToRaster(
  file: Blob,
  limits: ImageLimits = IMAGE_LIMITS,
): Promise<RasterImage & { sourceWidth: number; sourceHeight: number }> {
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
  return { width, height, data, sourceWidth: img.naturalWidth, sourceHeight: img.naturalHeight };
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
): Promise<
  PreparedReceiptImage & {
    decoded: { width: number; height: number };
    /** Pixel size of the received image before the decode bound. */
    source: { width: number; height: number };
    decodeMs: number;
    preprocessMs: number;
  }
> {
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
    source: { width: raster.sourceWidth, height: raster.sourceHeight },
    decodeMs: t1 - t0,
    preprocessMs: t2 - t1,
  };
}

export interface ArchiveCopy {
  blob: Blob;
  width: number;
  height: number;
  /** The region of the decoded image that was kept (the whole image when not cropped). */
  box: CropBox;
  cropped: boolean;
  capped: boolean;
  cropConfidence: number | null;
  ms: number;
}

/**
 * The image that is stored instead of the original (ADR 0004): cropped to the receipt with
 * padding when the receipt can be found confidently, else the whole frame; the receipt's
 * width scaled to `targetWidth`; grayscale JPEG. EXIF orientation is applied by the browser.
 */
export async function makeArchiveCopy(file: Blob, settings: ArchiveSettings = ARCHIVE_SETTINGS): Promise<ArchiveCopy> {
  const t0 = performance.now();
  const decoded = await decodeToRaster(file);
  const raster = settings.grayscale ? toGrayscale(decoded) : decoded;
  const found = findReceiptBounds(raster);
  const box = found ? padBox(found.box, raster.width, raster.height, settings.padFraction) : { x: 0, y: 0, width: raster.width, height: raster.height };
  const size = archiveTargetSize(box.width, box.height, settings);

  const source = document.createElement('canvas');
  source.width = raster.width;
  source.height = raster.height;
  const target = document.createElement('canvas');
  target.width = size.width;
  target.height = size.height;
  try {
    const sctx = source.getContext('2d');
    const tctx = target.getContext('2d');
    if (!sctx || !tctx) throw new Error('Canvas is unavailable on this device');
    sctx.putImageData(new ImageData(new Uint8ClampedArray(raster.data), raster.width, raster.height), 0, 0);
    tctx.imageSmoothingQuality = 'high';
    tctx.drawImage(source, box.x, box.y, box.width, box.height, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) => target.toBlob(resolve, 'image/jpeg', settings.jpegQuality));
    if (!blob) throw new Error('JPEG encoding failed');
    return {
      blob,
      width: size.width,
      height: size.height,
      box,
      cropped: !!found,
      capped: size.capped,
      cropConfidence: found?.confidence ?? null,
      ms: performance.now() - t0,
    };
  } finally {
    source.width = 0;
    source.height = 0;
    target.width = 0;
    target.height = 0;
  }
}
