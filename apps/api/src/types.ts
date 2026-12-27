/** Shapes shared by the Worker and the app. */
export const FILE_KINDS = ['archive', 'thumbnail', 'ocr'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export interface SourceInfo {
  id: string;
  sha256: string;
  name: string;
  mime: string;
  bytes: number;
}

export interface ReceiptFile {
  id: string;
  kind: FileKind;
  page: number;
  part: number;
  sha256: string;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  sourceId: string | null;
  sourcePage: number;
  /** Pixels in the source image, after its own rotation. */
  crop: { x: number; y: number; width: number; height: number; rotation: number } | null;
}

/** What the owner can edit. Dates and times are exactly as printed, without a time zone. */
export interface ReceiptFields {
  merchant: string;
  purchaseDate: string | null;
  purchaseTime: string | null;
  currency: string;
  totalMinor: number | null;
  subtotalMinor: number | null;
  taxMinor: number | null;
  storeNumber: string;
  notes: string;
}

export interface NewReceipt extends ReceiptFields {
  /** The merchant line as it was read. */
  merchantText: string;
  /** Printed name the owner asked to remember for this merchant. */
  alias?: string;
  ocrText: string;
  recognition: Record<string, unknown>;
  sources: SourceInfo[];
  files: ReceiptFile[];
}

export interface ReceiptSummary {
  id: string;
  revision: number;
  merchant: string;
  merchantId: string | null;
  purchaseDate: string | null;
  currency: string;
  totalMinor: number | null;
  createdAt: string;
  deletedAt: string | null;
  thumbnailId: string | null;
}

export interface ReceiptDetail extends ReceiptSummary, ReceiptFields {
  merchantText: string;
  ocrText: string;
  recognition: Record<string, unknown>;
  updatedAt: string;
  sources: SourceInfo[];
  files: ReceiptFile[];
}

export interface MerchantSummary {
  id: string;
  name: string;
  aliases: string[];
  count: number;
  lastDate: string | null;
}

export const SORTS = ['newest', 'oldest', 'added', 'highest', 'lowest', 'merchant'] as const;
export type Sort = (typeof SORTS)[number];

export interface ReceiptPage {
  receipts: ReceiptSummary[];
  next: string | null;
  /** Matching receipts in total. Sent with the first page only. */
  count: number | null;
}

/** The parts of the Cloudflare bindings this Worker uses. */
export interface Statement {
  bind(...values: unknown[]): Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface Database {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<{ results: Record<string, unknown>[]; meta: { changes: number } }[]>;
}
export interface StoredObject {
  size: number;
  body?: ReadableStream;
}
export interface Bucket {
  head(key: string): Promise<StoredObject | null>;
  get(key: string): Promise<StoredObject | null>;
  put(key: string, body: ReadableStream | null, options: { sha256: string; httpMetadata: { contentType: string } }): Promise<StoredObject | null>;
  delete(keys: string | string[]): Promise<void>;
}
export interface Env {
  ACCESS_ISSUER?: string;
  ACCESS_AUD?: string;
  OWNER_EMAIL?: string;
  DB: Database;
  IMAGES: Bucket;
  ASSETS: { fetch(request: Request): Promise<Response> };
}
