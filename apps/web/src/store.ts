import type { FileKind, ReceiptFields, ReceiptItem } from '@receipts/api/types';
import type { OcrPage } from '@receipts/domain';
import type { CropBox, Rotation } from '@receipts/image-processing';

/** One picture of a receipt that has not been uploaded yet. */
export interface DraftPage {
  id: string;
  /** The stored picture to work from. A PDF page or HEIC photo was converted on this device. */
  imageId: string;
  source: { id: string; sha256: string; name: string; mime: string; bytes: number };
  sourcePage: number;
  rotation: Rotation;
  /** Null until the picture has been looked at. */
  crop: CropBox | null;
  /** One crop per receipt, when the picture seems to hold several. */
  receipts: CropBox[];
  /** What was read, or null until then. */
  text: OcrPage | null;
  /** Text that came with a PDF, so it doesn't have to be read from the picture. */
  embedded: OcrPage | null;
}

export interface PreparedFile {
  id: string;
  kind: FileKind;
  page: number;
  part: number;
  sha256: string;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  pageId: string;
}

export interface Draft {
  id: string;
  createdAt: string;
  /** reading: waiting for its text. review: waiting for the owner. saving: waiting to upload. */
  state: 'reading' | 'review' | 'saving';
  /** Changes whenever the pictures or crops change, so an outdated reading is dropped. */
  version: number;
  pages: DraftPage[];
  fields: ReceiptFields;
  /** Fields the owner filled in. Reading never changes these. */
  typed: (keyof ReceiptFields)[];
  items: ReceiptItem[];
  /** The owner changed the items, so reading leaves them alone. */
  itemsTyped?: boolean;
  /** More than their names, so they are right as they are. */
  itemsCorrected?: boolean;
  /** The store that names were looked up for. */
  namedFor?: string;
  /** Why a value should be checked, by field. */
  doubts: Partial<Record<keyof ReceiptFields | 'picture', string>>;
  merchantText: string;
  alias?: string;
  recognition: Record<string, unknown>;
  /** Files made for the upload. They are kept so a retry sends exactly the same ones. */
  files: PreparedFile[] | null;
  /** Why the last upload failed. `refused` means that repeating it won't help. */
  problem?: { text: string; refused: boolean };
}

export const EMPTY_FIELDS: ReceiptFields = {
  merchant: '',
  purchaseDate: null,
  purchaseTime: null,
  currency: 'USD',
  totalMinor: null,
  subtotalMinor: null,
  taxMinor: null,
  storeNumber: '',
  address: '',
  categoryId: null,
  fuelMinor: null,
  gallonsMilli: null,
  gallonPriceMilli: null,
  notes: '',
  kind: 'purchase',
};

function wait<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

let opening: Promise<IDBDatabase> | undefined;

function database(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('receipts-app', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('drafts', { keyPath: 'id' });
      request.result.createObjectStore('files');
      request.result.createObjectStore('cache');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error) => {
    opening = undefined;
    throw error;
  });
  return opening;
}

type StoreName = 'drafts' | 'files' | 'cache';

/** Runs `use` in one transaction and waits until its changes are on disk. */
async function transact<T>(names: StoreName[], mode: IDBTransactionMode, use: (...stores: IDBObjectStore[]) => Promise<T> | T): Promise<T> {
  const transaction = (await database()).transaction(names, mode, { durability: 'strict' });
  const finished = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('This device could not save the change.'));
  });
  const [result] = await Promise.all([use(...names.map((name) => transaction.objectStore(name))), finished]);
  return result;
}

const listeners = new Set<(id: string) => void>();
/** Calls `listener` whenever a draft changes in this window. */
export function onDraft(listener: (id: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const announce = (id: string) => listeners.forEach((listener) => listener(id));

/** A picture or prepared file, kept as plain bytes because Safari can't always store file objects. */
export interface StoredFile {
  id: string;
  content: Blob;
}
interface FileRecord {
  type: string;
  bytes: ArrayBuffer;
}
const toRecords = (files: StoredFile[]) => Promise.all(files.map(async ({ id, content }) => ({ id, record: { type: content.type, bytes: await content.arrayBuffer() } satisfies FileRecord })));

export async function readFile(id: string): Promise<Blob> {
  const record = await transact(['files'], 'readonly', (files) => wait<FileRecord | undefined>(files!.get(id)));
  if (!record) throw new Error('This picture is no longer on this device.');
  return new Blob([record.bytes], { type: record.type });
}

/** Fills in fields that were added after this draft was stored. */
const upToDate = (draft: Draft): Draft => ({
  ...draft, items: draft.items ?? [],
  fields: { ...EMPTY_FIELDS, ...draft.fields, kind: draft.fields.kind ?? ((draft.fields.totalMinor ?? 0) < 0 ? 'return' : 'purchase') },
});

export async function readDraft(id: string): Promise<Draft | undefined> {
  const draft = await transact(['drafts'], 'readonly', (drafts) => wait<Draft | undefined>(drafts!.get(id)));
  return draft && upToDate(draft);
}

export async function readDrafts(): Promise<Draft[]> {
  const all = await transact(['drafts'], 'readonly', (drafts) => wait<Draft[]>(drafts!.getAll()));
  return all.map(upToDate).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function addDrafts(added: Draft[], files: StoredFile[] = []): Promise<void> {
  const records = await toRecords(files);
  await transact(['drafts', 'files'], 'readwrite', (drafts, stored) => {
    for (const { id, record } of records) stored!.put(record, id);
    for (const draft of added) drafts!.put(draft);
  });
  added.forEach((draft) => announce(draft.id));
}

/** Changes a draft in one step, so typing and reading at the same time can't undo each other. */
export async function changeDraft(id: string, change: (draft: Draft) => void, files: StoredFile[] = []): Promise<Draft | undefined> {
  const records = await toRecords(files);
  const draft = await transact(['drafts', 'files'], 'readwrite', async (drafts, stored) => {
    const found = await wait<Draft | undefined>(drafts!.get(id));
    if (!found) return undefined;
    const current = upToDate(found);
    change(current);
    for (const { id: file, record } of records) stored!.put(record, file);
    drafts!.put(current);
    return current;
  });
  if (draft) announce(id);
  return draft;
}

/** Removes a draft, and every file that no other draft needs. Receipts split from one scan share its picture. */
export async function removeDraft(id: string): Promise<void> {
  await transact(['drafts', 'files'], 'readwrite', async (drafts, stored) => {
    drafts!.delete(id);
    const left = await wait<Draft[]>(drafts!.getAll());
    const needed = new Set(left.flatMap((draft) => [...draft.pages.map((page) => page.imageId), ...(draft.files ?? []).map((file) => file.id)]));
    for (const key of await wait(stored!.getAllKeys())) if (!needed.has(String(key))) stored!.delete(key);
  });
  announce(id);
}

/** Copies of what the server last sent, for opening quickly and offline. */
export const readCache = <T>(key: string): Promise<T | undefined> => transact(['cache'], 'readonly', (store) => wait<T | undefined>(store!.get(key)));
export const writeCache = (key: string, value: unknown): Promise<void> => transact(['cache'], 'readwrite', (store) => void store!.put(value, key));
export const clearCache = (): Promise<void> => transact(['cache'], 'readwrite', (store) => void store!.clear());
