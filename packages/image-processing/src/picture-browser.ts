import { ARCHIVE_SETTINGS, findPaperShape, findReceiptBounds, findReceiptRegions, padBox, splitHeight, type CropBox } from './archive.ts';
import { findBend, flatten, scaleBend } from './bend.ts';
import { invertBoxes } from './boxes.ts';
import { DecodeError, encodePng } from './decode-browser.ts';
import { applyVariant, toGrayscale } from './ops.ts';
import { rotate, type Point } from './paper.ts';
import { removePen } from './pen.ts';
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
/** Large lettering, such as a store's name in its logo, is only read well at a small size. */
const HEADER_WIDTH = 500;
const HEADER_SHAPE = 0.6;
/** Logos are above this part of the width. */
const LOGO_SHAPE = 0.45;
/** A few lines on their own are read at this width, then at the next ones for a second opinion. */
const LINE_WIDTHS = [1000, 1500, 700];
const LOOK_SIZE = 1024;
/** The slope of the print is measured in a picture of this size, because letters must be visible. */
const BEND_SIZE = 2000;
/** Paper that isn't flat is drawn straight at this width, from at most this many pixels. */
const FLAT_WIDTH = 1250;
const FLAT_PIXELS = 8_000_000;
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

/** The sheet of paper in a picture, to be drawn upright and without anything around it. */
interface Cutout {
  outline: Point[];
  tone: number;
  /** The picture is turned back by this angle around its corner, before the crop. */
  tilt: number;
}

/** Draws part of a picture at a given size, without ever needing a full-size canvas. */
async function withCanvas<T>(picture: Picture, crop: CropBox, width: number, height: number, use: (canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) => T | Promise<T>, cutout?: Cutout): Promise<T> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('This device ran out of memory for the picture.');
    const { image, rotation } = picture;
    context.imageSmoothingQuality = 'high';
    if (cutout) {
      context.fillStyle = `rgb(${cutout.tone} ${cutout.tone} ${cutout.tone})`;
      context.fillRect(0, 0, width, height);
    }
    context.scale(width / crop.width, height / crop.height);
    context.translate(-crop.x, -crop.y);
    if (cutout) {
      context.rotate(-cutout.tilt);
      context.beginPath();
      for (const point of cutout.outline) context.lineTo(...point);
      context.clip();
    }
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

/** A small copy of a whole picture to look at. */
async function lookAt(picture: Picture): Promise<{ small: RasterImage; scale: number }> {
  const scale = Math.min(1, LOOK_SIZE / Math.max(picture.width, picture.height));
  const width = Math.max(1, Math.round(picture.width * scale));
  const height = Math.max(1, Math.round(picture.height * scale));
  return { small: await withCanvas(picture, whole(picture), width, height, pixels), scale };
}

function enlarge(picture: Picture, small: RasterImage, scale: number, box: CropBox): CropBox {
  const padded = padBox(box, small.width, small.height);
  const x = Math.floor(padded.x / scale);
  const y = Math.floor(padded.y / scale);
  return {
    x,
    y,
    width: Math.min(picture.width - x, Math.ceil(padded.width / scale)),
    height: Math.min(picture.height - y, Math.ceil(padded.height / scale)),
  };
}

/** Suggests a crop around the receipt, and one crop per receipt when a scan holds several. */
export async function lookAtPicture(picture: Picture): Promise<{ crop: CropBox; receipts: CropBox[] }> {
  const { small, scale } = await lookAt(picture);
  const found = findReceiptBounds(small);
  return { crop: found ? enlarge(picture, small, scale, found.box) : whole(picture), receipts: findReceiptRegions(small).map((box) => enlarge(picture, small, scale, box)) };
}

export interface ReadingStrip {
  image: Blob;
  y: number;
  width: number;
  height: number;
}

/** What to read: only the paper and upright, or the crop as it is when the paper's shape is unclear or another part was chosen. */
async function readingArea(picture: Picture, crop: CropBox): Promise<{ area: CropBox; cutout?: Cutout }> {
  const { small, scale } = await lookAt(picture);
  const paper = findPaperShape(small, { x: crop.x * scale, y: crop.y * scale, width: crop.width * scale, height: crop.height * scale });
  if (!paper) return { area: crop };
  const outline = paper.outline.map(([x, y]): Point => [x / scale, y / scale]);
  const upright = outline.map((point) => rotate(point, -paper.tilt));
  const [xs, ys] = [upright.map(([x]) => x), upright.map(([, y]) => y)];
  // Print that touches the side of the picture is hard to read.
  const margin = 0.02 * (Math.max(...xs) - Math.min(...xs));
  const [x, y] = [Math.min(...xs) - margin, Math.min(...ys) - margin];
  const area = { x, y, width: Math.max(...xs) + margin - x, height: Math.max(...ys) + margin - y };
  return { area, cutout: { outline, tone: Math.round(paper.tone), tilt: paper.tilt } };
}

/** A copy of a slanted or curling receipt with level print, and its size compared with the picture. Null when it is level as it is. */
async function straighten(picture: Picture, crop: CropBox): Promise<{ picture: Picture; scale: number } | null> {
  const copy = (scale: number) => withCanvas(picture, crop, Math.max(2, Math.round(crop.width * scale)), Math.max(2, Math.round(crop.height * scale)), pixels);
  const small = Math.min(1, BEND_SIZE / Math.max(crop.width, crop.height));
  const image = await copy(small);
  const bend = findBend(image);
  if (!bend) return null;
  const large = Math.min(1, Math.sqrt(FLAT_PIXELS / (crop.width * crop.height)));
  const source = large > small * 1.1 ? await copy(large) : image;
  const factor = source.width / image.width;
  const own = scaleBend(bend, factor);
  const enlarged = FLAT_WIDTH / own.width;
  const flat = await openPicture(await encodePng(flatten(source, own, enlarged)));
  return { picture: flat, scale: small * factor * enlarged };
}

/** A receipt prepared for reading. */
export interface ReadingPage {
  width: number;
  height: number;
  /** Size compared with the picture. */
  scale: number;
  /** The whole receipt at a sharp fixed width, in strips when it is long. */
  strips(): AsyncGenerator<ReadingStrip>;
  /** The top part again, small, for large lettering. Its position and height are those within the page. */
  header(): Promise<{ image: Blob; width: number; height: number; pageHeight: number }>;
  /** Only the part from `top` to `bottom`, in pixels of the page. Each attempt has another size. */
  part(top: number, bottom: number, attempt: number): Promise<ReadingStrip>;
}

export async function preparePage(photo: Picture, crop: CropBox): Promise<ReadingPage> {
  const { area: found, cutout } = await readingArea(photo, crop);
  const straight = cutout ? null : await straighten(photo, crop);
  const picture = straight?.picture ?? photo;
  const area = straight ? whole(straight.picture) : found;
  const scale = Math.min(1, READ_WIDTH / Math.min(area.width, area.height));
  const width = Math.max(1, Math.round(area.width * scale));
  const pageHeight = Math.max(1, Math.round(area.height * scale));
  const draw = (y: number, height: number, toWidth: number, toHeight: number, change = (image: RasterImage) => image) =>
    withCanvas(picture, { x: area.x, y: area.y + y / scale, width: area.width, height: height / scale }, toWidth, toHeight,
      (canvas, context) => encodePng(change(applyVariant(removePen(pixels(canvas, context), ((LOGO_SHAPE * width - y) * toWidth) / width), 'gray-contrast'))), cutout);
  return {
    width,
    height: pageHeight,
    scale: scale * (straight?.scale ?? 1),
    async *strips() {
      for (const { y, height } of splitHeight(pageHeight, READ_STRIP, READ_OVERLAP)) yield { image: await draw(y, height, width, height, (image) => invertBoxes(image, LOGO_SHAPE * width - y)), y, width, height };
    },
    async header() {
      const height = Math.min(pageHeight, Math.round(width * HEADER_SHAPE));
      const small = Math.min(1, HEADER_WIDTH / width);
      const size = { width: Math.round(width * small), height: Math.max(1, Math.round(height * small)) };
      return { image: await draw(0, height, size.width, size.height), ...size, pageHeight: height };
    },
    async part(top, bottom, attempt) {
      const y = Math.max(0, Math.floor(top));
      const height = Math.max(1, Math.min(pageHeight, Math.ceil(bottom)) - y);
      const toWidth = LINE_WIDTHS[attempt % LINE_WIDTHS.length]!;
      const size = { width: toWidth, height: Math.max(1, Math.round((height * toWidth) / width)) };
      return { image: await draw(y, height, size.width, size.height, (image) => invertBoxes(image, ((LOGO_SHAPE * width - y) * toWidth) / width)), y, ...size };
    },
  };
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
