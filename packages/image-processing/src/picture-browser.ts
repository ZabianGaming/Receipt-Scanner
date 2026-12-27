import { ARCHIVE_SETTINGS, findReceiptBounds, findReceiptRegions, padBox, splitHeight, type CropBox } from './archive.ts';
import { DecodeError, encodePng } from './decode-browser.ts';
import { applyVariant, toGrayscale } from './ops.ts';
import type { RasterImage } from './raster.ts';

export type Rotation = 0 | 90 | 180 | 270;

/** An opened photo or scan. Sizes and crops refer to the picture after `rotation`. */
export interface Picture {
  image: HTMLImageElement;
  width: number;
  height: number;
  rotation: Rotation;
}

/** Text is read at this width. Wider adds time, not accuracy, at receipt print sizes. */
const READ_WIDTH = 1500;
const READ_STRIP = 3600;
const READ_OVERLAP = 160;
const LOOK_SIZE = 1024;
const THUMBNAIL = { width: 160, height: 220 };

/** Opens a picture. The browser applies the camera's own orientation. */
export async function openPicture(file: Blob, rotation: Rotation = 0): Promise<Picture> {
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.decoding = 'async';
  image.src = url;
  try {
    await image.decode();
  } catch {
    throw new DecodeError(`This picture can't be opened${file.type ? ` (${file.type})` : ''}.`);
  } finally {
    URL.revokeObjectURL(url);
  }
  if (!image.naturalWidth) throw new DecodeError("This picture can't be opened.");
  return rotatePicture({ image, width: 0, height: 0, rotation: 0 }, rotation);
}

export function rotatePicture({ image }: Picture, rotation: Rotation): Picture {
  const { naturalWidth: w, naturalHeight: h } = image;
  return rotation % 180 ? { image, width: h, height: w, rotation } : { image, width: w, height: h, rotation };
}

/** Draws part of a picture at a given size, without ever needing a full-size canvas. */
async function withCanvas<T>(picture: Picture, crop: CropBox, width: number, height: number, use: (canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) => T | Promise<T>): Promise<T> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('This device ran out of memory for the picture.');
    const { image, rotation } = picture;
    context.imageSmoothingQuality = 'high';
    context.scale(width / crop.width, height / crop.height);
    context.translate(-crop.x, -crop.y);
    if (rotation === 90) context.translate(image.naturalHeight, 0);
    if (rotation === 180) context.translate(image.naturalWidth, image.naturalHeight);
    if (rotation === 270) context.translate(0, image.naturalWidth);
    context.rotate((rotation * Math.PI) / 180);
    context.drawImage(image, 0, 0);
    context.resetTransform();
    return await use(canvas, context);
  } finally {
    // Safari keeps canvas memory until the size is cleared.
    canvas.width = 0;
    canvas.height = 0;
  }
}

function pixels(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D): RasterImage {
  const { width, height } = canvas;
  return { width, height, data: context.getImageData(0, 0, width, height).data };
}

async function toJpeg(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D, quality: number): Promise<Blob> {
  const gray = toGrayscale(pixels(canvas, context));
  context.putImageData(new ImageData(new Uint8ClampedArray(gray.data), gray.width, gray.height), 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob) throw new Error('This device could not save the picture.');
  return blob;
}

const whole = ({ width, height }: Picture): CropBox => ({ x: 0, y: 0, width, height });

/** Suggests a crop around the receipt, and one crop per receipt when a scan holds several. */
export async function lookAtPicture(picture: Picture): Promise<{ crop: CropBox; receipts: CropBox[] }> {
  const scale = Math.min(1, LOOK_SIZE / Math.max(picture.width, picture.height));
  const width = Math.max(1, Math.round(picture.width * scale));
  const height = Math.max(1, Math.round(picture.height * scale));
  const small = await withCanvas(picture, whole(picture), width, height, pixels);
  const enlarge = (box: CropBox): CropBox => {
    const padded = padBox(box, width, height);
    const x = Math.floor(padded.x / scale);
    const y = Math.floor(padded.y / scale);
    return {
      x,
      y,
      width: Math.min(picture.width - x, Math.ceil(padded.width / scale)),
      height: Math.min(picture.height - y, Math.ceil(padded.height / scale)),
    };
  };
  const found = findReceiptBounds(small);
  return { crop: found ? enlarge(found.box) : whole(picture), receipts: findReceiptRegions(small).map(enlarge) };
}

export interface ReadingStrip {
  image: Blob;
  y: number;
  width: number;
  height: number;
}

/** The cropped receipt prepared for reading: a sharp fixed width, in strips when it is long. */
export async function* readingStrips(picture: Picture, crop: CropBox): AsyncGenerator<ReadingStrip & { page: { width: number; height: number; scale: number } }> {
  const scale = Math.min(1, READ_WIDTH / Math.min(crop.width, crop.height));
  const width = Math.max(1, Math.round(crop.width * scale));
  const page = { width, height: Math.max(1, Math.round(crop.height * scale)), scale };
  for (const { y, height } of splitHeight(page.height, READ_STRIP, READ_OVERLAP)) {
    const part = { x: crop.x, y: crop.y + y / scale, width: crop.width, height: height / scale };
    const image = await withCanvas(picture, part, width, height, (canvas, context) => encodePng(applyVariant(pixels(canvas, context), 'gray-contrast')));
    yield { image, y, width, height, page };
  }
}

export interface StoredPicture {
  blob: Blob;
  width: number;
  height: number;
}

/** The copy that is kept (ADR 0004): grayscale, a fixed receipt width, in overlapping parts when long. */
export async function archiveParts(picture: Picture, crop: CropBox): Promise<StoredPicture[]> {
  const { targetWidth, maxPartHeight, partOverlap, jpegQuality } = ARCHIVE_SETTINGS;
  const scale = Math.min(1, targetWidth / Math.min(crop.width, crop.height));
  const width = Math.max(1, Math.round(crop.width * scale));
  const parts: StoredPicture[] = [];
  for (const { y, height } of splitHeight(Math.max(1, Math.round(crop.height * scale)), maxPartHeight, partOverlap)) {
    const part = { x: crop.x, y: crop.y + y / scale, width: crop.width, height: height / scale };
    parts.push({ blob: await withCanvas(picture, part, width, height, (canvas, context) => toJpeg(canvas, context, jpegQuality)), width, height });
  }
  return parts;
}

/** A small picture of the top of the receipt for lists. */
export async function makeThumbnail(picture: Picture, crop: CropBox): Promise<StoredPicture> {
  const { width, height } = THUMBNAIL;
  const top = { ...crop, height: Math.min(crop.height, (crop.width * height) / width) };
  const shown = Math.max(1, Math.round((top.height / top.width) * width));
  return { blob: await withCanvas(picture, top, width, shown, (canvas, context) => toJpeg(canvas, context, 0.7)), width, height: shown };
}

/** A color picture for the screen, at most `size` pixels on its short side. */
export function previewPicture(picture: Picture, crop: CropBox, size: number): Promise<StoredPicture> {
  const scale = Math.min(1, size / Math.min(crop.width, crop.height), Math.sqrt(ARCHIVE_SETTINGS.maxPixels / 2 / (crop.width * crop.height)));
  const width = Math.max(1, Math.round(crop.width * scale));
  const height = Math.max(1, Math.round(crop.height * scale));
  return withCanvas(picture, crop, width, height, async (canvas) => {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob) throw new Error('This device ran out of memory for the picture.');
    return { blob, width, height };
  });
}
