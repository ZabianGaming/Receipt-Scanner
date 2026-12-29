import type { MerchantSummary } from '@receipts/api/types';
import type { NormalizedOcrDocument, OcrPage } from '@receipts/domain';
import { lookAtPicture, openPicture, preparePage } from '@receipts/image-processing';
import { addHeader, joinPages, joinStrips, medianCharWidth, OcrCancelledError, type OcrEngine, type StripText } from '@receipts/ocr-core';
import { browserAssetOptions, createTesseractEngine, TESSERACT_JS_VERSION } from '@receipts/ocr-tesseract';
import { checkDates } from './dates.ts';
import { message } from './dom.ts';
import { checkItems } from './item-lines.ts';
import type { ReadPart } from './reread.ts';
import { PARSER_VERSION } from '@receipts/receipt-parser';
import { changeDraft, onDraft, readCache, readDraft, readDrafts, readFile, type Draft, type DraftPage, type StoredFile } from './store.ts';
import { applyReading, merchantCatalog, READER_VERSION } from './suggest.ts';

let engine: Promise<OcrEngine> | undefined;

function startEngine(): Promise<OcrEngine> {
  const start = async () => {
    // The service worker already keeps the reader's files for offline use.
    const created = createTesseractEngine({ workerOptions: (base) => ({ ...browserAssetOptions(base), cacheMethod: 'none' }) });
    await created.initialize({ languages: ['eng'], assetBaseUrl: `/receipts/ocr/tesseract/${TESSERACT_JS_VERSION}` });
    return created;
  };
  engine ??= start().catch((error) => {
    engine = undefined;
    throw navigator.onLine ? error : new Error('The text reader has not been downloaded yet. Connect to the internet once.');
  });
  return engine;
}

export interface Progress {
  id: string;
  text: string;
  /** 0 to 1, or null when unknown. */
  part: number | null;
}
const watchers = new Set<(progress: Progress) => void>();
export function onProgress(watcher: (progress: Progress) => void): () => void {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
}
const tell = (progress: Progress) => watchers.forEach((watcher) => watcher(progress));

interface PageReading {
  text: OcrPage;
  docs: NormalizedOcrDocument[];
  /** Character width in the picture itself, however it was scaled for reading. */
  characterWidth: number | null;
}

async function readPage(id: string, draftPage: DraftPage, step: string, signal: AbortSignal): Promise<PageReading> {
  if (draftPage.embedded) return { text: draftPage.embedded, docs: [], characterWidth: null };
  tell({ id, text: `${step}Preparing the text reader…`, part: null });
  const reader = await startEngine();
  const picture = await openPicture(await readFile(draftPage.imageId), draftPage.rotation);
  const crop = draftPage.crop ?? { x: 0, y: 0, width: picture.width, height: picture.height };
  const page = await preparePage(picture, crop);
  const strips: StripText[] = [];
  for await (const { image, y, width, height } of page.strips()) {
    const onProgress = ({ stage, progress }: { stage: string; progress: number }) => {
      if (stage === 'recognizing') tell({ id, text: `${step}Reading the receipt…`, part: Math.min(1, (y + progress * height) / page.height) });
    };
    strips.push({ doc: await reader.recognize({ pageIndex: 0, width, height, data: image }, { signal, onProgress }), y, height });
  }
  const top = await page.header();
  const header = await reader.recognize({ pageIndex: 0, width: top.width, height: top.height, data: top.image }, { signal, scattered: true });
  const whole = addHeader(joinStrips(strips, page.width, page.height, 0), header, top.pageHeight);
  const readPart: ReadPart = async (from, to, attempt) => {
    const { image, y, width, height } = await page.part(from * page.height, to * page.height, attempt);
    const doc = await reader.recognize({ pageIndex: 0, width, height, data: image }, { signal });
    return joinStrips([{ doc, y, height: (height * page.width) / width }], page.width, page.height, 0).lines;
  };
  const text = await checkItems(await checkDates(whole, readPart), readPart);
  const docs = strips.map((strip) => strip.doc);
  const width = medianCharWidth(joinPages([text], docs));
  return { text, docs, characterWidth: width && width / page.scale };
}

async function readReceipt(draft: Draft, signal: AbortSignal): Promise<void> {
  const { id, version } = draft;
  const isCurrent = (d: Draft) => d.version === version && d.state === 'reading';
  let { pages } = draft;
  for (const page of draft.pages) {
    if (page.crop) continue;
    tell({ id, text: 'Finding the receipt…', part: null });
    const found = await lookAtPicture(await openPicture(await readFile(page.imageId), page.rotation));
    const changed = await changeDraft(id, (d) => {
      const target = d.pages.find((p) => p.id === page.id);
      if (isCurrent(d) && target) Object.assign(target, found);
    });
    if (!changed || !isCurrent(changed)) return;
    pages = changed.pages;
  }
  const readings: PageReading[] = [];
  for (const [i, page] of pages.entries()) {
    readings.push(await readPage(id, page, pages.length > 1 ? `Picture ${i + 1} of ${pages.length}: ` : '', signal));
  }
  const catalog = merchantCatalog((await readCache<MerchantSummary[]>('merchants')) ?? []);
  const doc = joinPages(readings.map((r) => r.text), readings.flatMap((r) => r.docs));
  const widths = readings.map((r) => r.characterWidth).filter((width) => width !== null);
  await changeDraft(id, (d) => {
    if (!isCurrent(d)) return;
    applyReading(d, doc, widths.length ? Math.min(...widths) : null, catalog);
    d.pages.forEach((page, i) => (page.text = readings[i]!.text));
    d.state = 'review';
  });
}

/** Drafts that failed since the app was opened. They are tried again the next time. */
const failed = new Set<string>();

/** Reads the pictures of waiting drafts again after reading failed, or the app learned to read better. Typed values and chosen crops are kept. */
async function repeatOldReadings(): Promise<void> {
  // The text reader may not be on this device yet.
  if (!navigator.onLine) return;
  const isOld = (d: Draft) => d.state === 'review' && !failed.has(d.id) && d.recognition.reader !== READER_VERSION && d.pages.some((page) => !page.embedded);
  for (const { id, pages } of (await readDrafts()).filter(isOld)) {
    // A crop of the whole picture means that the receipt wasn't found. One that seemed to hold several receipts wasn't chosen by the owner, and may include the background.
    const uncropped = new Set<string>();
    try {
      for (const page of pages) {
        if (page.receipts.length > 1) uncropped.add(page.id);
        const { width, height } = await openPicture(await readFile(page.imageId), page.rotation);
        if (page.crop && page.crop.width >= width && page.crop.height >= height) uncropped.add(page.id);
      }
    } catch {
      failed.add(id);
      continue;
    }
    await changeDraft(id, (d) => {
      if (!isOld(d)) return;
      for (const page of d.pages) if (uncropped.has(page.id)) page.crop = null;
      d.version += 1;
      d.state = 'reading';
      d.files = null;
    });
  }
}

/** Fills in drafts again that were read before the app learned to find more, such as fuel. Typed values are kept. */
async function refreshReadings(): Promise<void> {
  const isOld = (d: Draft) => d.state === 'review' && typeof d.recognition.parser === 'string' && d.recognition.parser !== PARSER_VERSION && d.pages.every((page) => page.text);
  const old = (await readDrafts()).filter(isOld);
  if (!old.length) return;
  const catalog = merchantCatalog((await readCache<MerchantSummary[]>('merchants')) ?? []);
  for (const { id } of old) {
    await changeDraft(id, (d) => {
      if (!isOld(d)) return;
      const engine = d.recognition.engine as NormalizedOcrDocument['engine'];
      const { durationMs, characterWidth } = d.recognition as { durationMs: number; characterWidth: number | null };
      applyReading(d, { ...joinPages(d.pages.map((page) => page.text!), []), engine, durationMs }, characterWidth, catalog);
    });
  }
}

let reading: { id: string; version: number; controller: AbortController } | undefined;
let running = false;

/** Reads waiting drafts one at a time, oldest first. */
export async function readWaiting(): Promise<void> {
  if (running) return;
  running = true;
  try {
    await repeatOldReadings().catch(() => {});
    await refreshReadings();
    let draft: Draft | undefined;
    while ((draft = (await readDrafts()).find((d) => d.state === 'reading'))) {
      const { id, version } = draft;
      reading = { id, version, controller: new AbortController() };
      try {
        await readReceipt(draft, reading.controller.signal);
      } catch (error) {
        if (error instanceof OcrCancelledError) continue;
        // Without a connection, it is tried again as soon as there is one.
        if (navigator.onLine) failed.add(id);
        await changeDraft(id, (d) => {
          if (d.version !== version || d.state !== 'reading') return;
          d.state = 'review';
          delete d.recognition.reader;
          d.doubts = { picture: `${message(error)} You can still fill in the details yourself.` };
        });
      }
    }
  } finally {
    running = false;
    reading = undefined;
  }
}

// Stop reading a draft that was removed, changed or finished by hand.
onDraft(async (id) => {
  const active = reading;
  if (active?.id !== id) return;
  const draft = await readDraft(id);
  if (draft?.version !== active.version || draft.state !== 'reading') active.controller.abort();
});

/** Changes a draft's pictures and reads them again. */
export async function changePictures(id: string, change: (draft: Draft) => void, files: StoredFile[] = []): Promise<void> {
  await changeDraft(id, (draft) => {
    change(draft);
    draft.version += 1;
    draft.state = 'reading';
    draft.files = null;
    draft.doubts = {};
  }, files);
  void readWaiting();
}
