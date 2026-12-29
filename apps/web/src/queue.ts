import type { NewReceipt } from '@receipts/api/types';
import { sha256Hex, type NormalizedOcrDocument } from '@receipts/domain';
import { archiveParts, makeThumbnail, openPicture } from '@receipts/image-processing';
import { joinPages } from '@receipts/ocr-core';
import { api, Offline, Refused, SignInRequired } from './api.ts';
import { message } from './dom.ts';
import { changeDraft, readDraft, readDrafts, readFile, removeDraft, type Draft, type PreparedFile, type StoredFile } from './store.ts';

const MAX_TEXT = 200_000;

/** Makes the files to keep: every picture in parts, a small picture for lists, and what was read. */
async function prepare(draft: Draft): Promise<{ files: PreparedFile[]; contents: StoredFile[] }> {
  const files: PreparedFile[] = [];
  const contents: StoredFile[] = [];
  const add = async ({ content, ...file }: Omit<PreparedFile, 'id' | 'sha256' | 'mime' | 'bytes'> & { content: Blob }) => {
    const id = crypto.randomUUID();
    files.push({ ...file, id, sha256: await sha256Hex(await content.arrayBuffer()), mime: content.type, bytes: content.size });
    contents.push({ id, content });
  };
  for (const [index, page] of draft.pages.entries()) {
    const picture = await openPicture(await readFile(page.imageId), page.rotation);
    const crop = page.crop ?? { x: 0, y: 0, width: picture.width, height: picture.height };
    if (index === 0) {
      const { blob, width, height } = await makeThumbnail(picture, crop);
      await add({ kind: 'thumbnail', page: 0, part: 0, content: blob, width, height, pageId: page.id });
    }
    for (const [part, { blob, width, height }] of (await archiveParts(picture, crop)).entries()) {
      await add({ kind: 'archive', page: index, part, content: blob, width, height, pageId: page.id });
    }
  }
  const texts = draft.pages.map((page) => page.text).filter((text) => text !== null);
  if (texts.length) {
    const engine = draft.recognition.engine as NormalizedOcrDocument['engine'] | undefined;
    const doc = { ...joinPages(texts, []), ...(engine ? { engine } : {}) };
    const content = new Blob([JSON.stringify(doc)], { type: 'application/json' });
    await add({ kind: 'ocr', page: 0, part: 0, content, width: null, height: null, pageId: draft.pages[0]!.id });
  }
  return { files, contents };
}

function toReceipt(draft: Draft, files: PreparedFile[]): NewReceipt {
  const sources = new Map(draft.pages.map((page) => [page.source.id, page.source]));
  const lines = draft.pages.flatMap((page) => page.text?.lines.map((line) => line.text) ?? []);
  return {
    ...draft.fields,
    items: draft.items,
    merchantText: draft.merchantText,
    ...(draft.alias ? { alias: draft.alias } : {}),
    ocrText: lines.join('\n').slice(0, MAX_TEXT),
    recognition: { ...draft.recognition, ...(draft.itemsCorrected ? { itemsCorrected: true } : {}) },
    sources: [...sources.values()],
    files: files.map(({ pageId, ...file }) => {
      const page = draft.pages.find((p) => p.id === pageId)!;
      return {
        ...file,
        sourceId: page.source.id,
        sourcePage: page.sourcePage,
        crop: page.crop && file.kind !== 'ocr' ? { ...page.crop, rotation: page.rotation } : null,
      };
    }),
  };
}

async function send(draft: Draft): Promise<void> {
  let { files } = draft;
  if (!files) {
    const prepared = await prepare(draft);
    files = prepared.files;
    await changeDraft(draft.id, (d) => (d.files = prepared.files), prepared.contents);
  }
  const { saved, missing } = await api.start(draft.id, toReceipt(draft, files));
  if (!saved) {
    for (const file of files) if (missing.includes(file.id)) await api.upload(draft.id, file.id, await readFile(file.id));
    await api.complete(draft.id);
  }
  // Only now is the receipt safely stored, so the copy on this device can go.
  await removeDraft(draft.id);
}

const listeners = new Set<() => void>();
/** Calls `listener` after receipts have been saved to the server. */
export function onSaved(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

async function sendAll(retry: boolean): Promise<void> {
  let saved = 0;
  try {
    for (const { id } of await readDrafts()) {
      const draft = await readDraft(id);
      if (draft?.state !== 'saving' || (draft.problem?.refused && !retry)) continue;
      try {
        await send(draft);
        saved += 1;
      } catch (error) {
        await changeDraft(id, (d) => (d.problem = { text: message(error), refused: error instanceof Refused }));
        if (error instanceof Offline || error instanceof SignInRequired) return;
      }
    }
  } finally {
    if (saved) listeners.forEach((listener) => listener());
  }
}

let sending: Promise<void> | undefined;
let again = false;

/** Uploads waiting receipts. `retry` also tries the ones the server refused. */
export function sendWaiting(retry = false): Promise<void> {
  if (sending) {
    // A receipt saved during an upload is sent right after it.
    again = true;
    return sending;
  }
  const run = async () => {
    do {
      again = false;
      // Another window may be uploading the same receipts.
      await (navigator.locks ? navigator.locks.request('receipts-upload', () => sendAll(retry)) : sendAll(retry));
    } while (again);
  };
  sending = run().finally(() => (sending = undefined));
  return sending;
}
