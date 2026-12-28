import { sha256Hex } from '@receipts/domain';
import { message } from './dom.ts';
import { pdfLines, type PdfText } from './pdf-text.ts';
import { EMPTY_FIELDS, type Draft, type DraftPage } from './store.ts';

const MAX_MEGABYTES = 60;
const MAX_PDF_PAGES = 40;
/** PDF pages are drawn at about 200 dots per inch, as a scanner would. */
const PDF_WIDTH = 1700;
const MAX_PIXELS = 16_000_000;
/** A scanner's PDF has no text, or just a stamp. Anything shorter than this is read from the picture. */
const MIN_PDF_LINES = 5;

type Source = DraftPage['source'];

/** A picture that was opened but not stored yet. */
export interface OpenedPage {
  page: DraftPage;
  image: Blob;
}

function newPage(image: Blob, source: Source, sourcePage = 0, embedded: DraftPage['embedded'] = null): OpenedPage {
  return { image, page: { id: crypto.randomUUID(), imageId: crypto.randomUUID(), source, sourcePage, rotation: 0, crop: null, receipts: [], text: null, embedded } };
}

/** Recognizes a file by its contents, because names and types are often missing or wrong. */
function kindOf(bytes: Uint8Array): 'pdf' | 'heic' | 'image' {
  const start = String.fromCharCode(...bytes.subarray(0, 1024));
  if (start.includes('%PDF-')) return 'pdf';
  return start.slice(4, 8) === 'ftyp' && /^(?:hei|hev|mif1|msf1)/.test(start.slice(8, 12)) ? 'heic' : 'image';
}

async function canOpen(image: Blob): Promise<boolean> {
  const url = URL.createObjectURL(image);
  const element = new Image();
  element.src = url;
  try {
    await element.decode();
    return element.naturalWidth > 0;
  } catch {
    return false;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function drawPicture(width: number, height: number, draw: (canvas: HTMLCanvasElement) => Promise<unknown>): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    await draw(canvas);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.95));
    if (!blob) throw new Error('This device ran out of memory for the picture.');
    return blob;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** These readers are large, so they are only loaded when needed. By then, an update may have replaced them. */
function notLoaded(): never {
  throw new Error(navigator.onLine ? "This file's reader couldn't be loaded. Close and reopen the app, then add the file again." : 'This kind of file needs an internet connection the first time.');
}

/** Converts an iPhone photo for browsers that can't show it. Safari can, so it never needs this. */
async function convertHeic(bytes: Uint8Array): Promise<Blob> {
  const { default: libheif } = await import('libheif-js/wasm-bundle.js').catch(notLoaded);
  const images = new libheif.HeifDecoder().decode(bytes);
  const [photo] = images;
  if (!photo) throw new Error("This photo can't be opened.");
  try {
    const width = photo.get_width();
    const height = photo.get_height();
    return await drawPicture(width, height, async (canvas) => {
      const context = canvas.getContext('2d')!;
      const data = context.createImageData(width, height);
      const shown = await new Promise<ImageData | null>((resolve) => photo.display(data, resolve));
      if (!shown) throw new Error("This photo can't be opened.");
      context.putImageData(shown, 0, 0);
    });
  } finally {
    images.forEach((image) => image.free());
  }
}

async function openPdf(bytes: Uint8Array, source: Source): Promise<OpenedPage[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs').catch(notLoaded);
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).href;
  const base = `/receipts/ocr/pdf/${pdfjs.version}/`;
  const loading = pdfjs.getDocument({
    data: bytes,
    disableFontFace: true,
    wasmUrl: `${base}wasm/`,
    standardFontDataUrl: `${base}standard_fonts/`,
    cMapUrl: `${base}cmaps/`,
    iccUrl: `${base}iccs/`,
  });
  try {
    const pdf = await loading.promise;
    if (pdf.numPages > MAX_PDF_PAGES) throw new Error(`This PDF has ${pdf.numPages} pages. The limit is ${MAX_PDF_PAGES}.`);
    const pages: OpenedPage[] = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      const sheet = await pdf.getPage(number);
      const size = sheet.getViewport({ scale: 1 });
      const scale = Math.min(PDF_WIDTH / Math.min(size.width, size.height), Math.sqrt(MAX_PIXELS / (size.width * size.height)));
      const viewport = sheet.getViewport({ scale });
      const width = Math.round(viewport.width);
      const height = Math.round(viewport.height);
      const image = await drawPicture(width, height, (canvas) => sheet.render({ canvas, viewport }).promise);
      const { items } = await sheet.getTextContent();
      // Text on a turned page would come out in the wrong order, so that is read from the picture too.
      const lines = size.rotation ? [] : pdfLines(items.filter((item) => 'str' in item) as PdfText[], size.width, size.height);
      pages.push(newPage(image, source, number - 1, lines.length >= MIN_PDF_LINES ? { index: 0, width, height, lines } : null));
      sheet.cleanup();
    }
    return pages;
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'PasswordException') throw new Error('This PDF needs a password. Remove it first.');
    if (name === 'InvalidPDFException') throw new Error("This PDF is damaged and can't be opened.");
    throw error;
  } finally {
    await loading.destroy();
  }
}

/** Opens one chosen file. A PDF gives one picture per page. */
async function openFile(file: File): Promise<OpenedPage[]> {
  if (file.size > MAX_MEGABYTES * 1024 * 1024) throw new Error(`This file is too large. The limit is ${MAX_MEGABYTES} MB.`);
  // Copied, because Safari can lose access to a chosen file later.
  const bytes = new Uint8Array(await file.arrayBuffer());
  const source: Source = {
    id: crypto.randomUUID(),
    sha256: await sha256Hex(bytes),
    name: file.name.slice(0, 255),
    mime: file.type.slice(0, 100),
    bytes: bytes.length,
  };
  const kind = kindOf(bytes);
  if (kind === 'pdf') return openPdf(bytes, source);
  let image = new Blob([bytes], { type: file.type });
  if (!(await canOpen(image))) {
    if (kind !== 'heic') throw new Error("This isn't a picture or PDF that can be opened here.");
    image = await convertHeic(bytes);
  }
  return [newPage(image, source)];
}

export async function openFiles(files: File[]): Promise<{ pages: OpenedPage[]; problems: string[] }> {
  const pages: OpenedPage[] = [];
  const problems: string[] = [];
  for (const file of files) {
    try {
      pages.push(...(await openFile(file)));
    } catch (error) {
      problems.push(`${file.name || 'File'}: ${message(error)}`);
    }
  }
  return { pages, problems };
}

/** `order` keeps receipts that were added together in their order. */
export function newDraft(pages: DraftPage[], order = 0): Draft {
  return {
    id: crypto.randomUUID(),
    createdAt: new Date(Date.now() + order).toISOString(),
    state: 'reading',
    version: 0,
    pages,
    fields: { ...EMPTY_FIELDS },
    typed: [],
    items: [],
    doubts: {},
    merchantText: '',
    recognition: {},
    files: null,
  };
}
