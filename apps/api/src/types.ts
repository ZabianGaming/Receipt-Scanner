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

/** What a receipt records. An exchange is both. */
export const KINDS = ['purchase', 'return', 'both'] as const;
export type ReceiptKind = (typeof KINDS)[number];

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
  /** Where the store is, as one line. */
  address: string;
  /** Only when it differs from what the fuel or the store implies. */
  categoryId: string | null;
  /** The part of the total that is fuel. */
  fuelMinor: number | null;
  /** Thousandths of a gallon. */
  gallonsMilli: number | null;
  /** Thousandths of a dollar. Pumps price to a tenth of a cent. */
  gallonPriceMilli: number | null;
  notes: string;
  kind: ReceiptKind;
}

/** One line of what was bought. */
export interface ReceiptItem {
  /** The store's shorthand, as printed. */
  text: string;
  /** The store's own number or barcode. Empty when none is printed. */
  code: string;
  /** The full name. Empty when it isn't known. */
  name: string;
  /** The name was suggested, and the owner hasn't confirmed it. */
  suggested: boolean;
  /** Thousandths, because weights have decimals. */
  quantityMilli: number;
  /** Such as "lb". Empty when things are counted. */
  unit: string;
  /** For the whole line. Negative for discounts, null when it couldn't be read. */
  minor: number | null;
}

export type ItemName = Pick<ReceiptItem, 'name' | 'suggested'>;

/** Something that can be bought, whatever a store calls it. */
export interface Product {
  id: string;
  name: string;
  brand: string;
  size: string;
  /** Such as "Paper goods". */
  type: string;
  /** Where it was looked up. */
  source: string;
  /** `item` is the store's code after a "#", or its shorthand without spaces. */
  printed: { merchant: string; item: string }[];
}

/** One time a product was bought. */
export interface Purchase extends Pick<ReceiptItem, 'quantityMilli' | 'unit' | 'minor'> {
  receiptId: string;
  purchaseDate: string | null;
  currency: string;
  merchant: string;
}

export interface NewReceipt extends ReceiptFields {
  items: ReceiptItem[];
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
  /** What it counts as, such as "Gas" or "Gas + Food & Dining". Empty when there is none. */
  category: string;
  purchaseDate: string | null;
  currency: string;
  totalMinor: number | null;
  /** Missing in copies saved by an earlier version. */
  kind?: ReceiptKind;
  createdAt: string;
  deletedAt: string | null;
  thumbnailId: string | null;
}

export interface ReceiptDetail extends ReceiptSummary, ReceiptFields {
  kind: ReceiptKind;
  items: ReceiptItem[];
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
  /** Phone numbers and addresses seen only on its receipts. Missing in copies saved by an earlier version. */
  places?: string[];
  /** Its usual category. */
  categoryId: string | null;
  count: number;
  lastDate: string | null;
}

export interface Category {
  id: string;
  name: string;
}

export interface Total {
  currency: string;
  minor: number;
}

export interface SpendingRow {
  /** Such as "2026-12". */
  month: string;
  categoryId: string | null;
  currency: string;
  merchantId: string | null;
  merchant: string;
  storeNumber: string;
  address: string;
  count: number;
  minor: number;
  gallonsMilli: number;
  /** What those gallons cost. */
  fuelMinor: number;
}

export interface Spending {
  rows: SpendingRow[];
  count: number;
  /** Receipts in this period that can't be counted. */
  noTotal: number;
  /** Receipts that can't be placed in any period. */
  noDate: number;
}

export const SORTS = ['newest', 'oldest', 'added', 'highest', 'lowest', 'merchant'] as const;
export type Sort = (typeof SORTS)[number];

export interface ReceiptPage {
  receipts: ReceiptSummary[];
  next: string | null;
  /** Matching receipts in total. Sent with the first page only. */
  count: number | null;
  /** Their sum by currency, or the sum of the part in the chosen category. Sent with the first page only. */
  totals: Total[] | null;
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
/** Cloudflare's language models. */
export interface TextModel {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}
export interface Env {
  ACCESS_ISSUER?: string;
  ACCESS_AUD?: string;
  OWNER_EMAIL?: string;
  DB: Database;
  IMAGES: Bucket;
  /** Left out where suggestions aren't wanted. Everything else works without it. */
  AI?: TextModel;
  ASSETS: { fetch(request: Request): Promise<Response> };
}
