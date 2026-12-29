import { parseIsoPurchaseDate } from '@receipts/domain';
import { FILE_KINDS, KINDS, type NewReceipt, type ReceiptFields, type ReceiptFile, type ReceiptItem, type ReceiptKind, type SourceInfo } from './types.ts';

export class InvalidInput extends Error {}

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 80;
const MAX_ITEMS = 300;
const MAX_MINOR = 9_999_999_999;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MIME = { archive: 'image/jpeg', thumbnail: 'image/jpeg', ocr: 'application/json' } as const;

type Input = Record<string, unknown>;

export const isId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

function check(ok: boolean, message: string): asserts ok {
  if (!ok) throw new InvalidInput(message);
}

export function record(value: unknown, name: string): Input {
  check(typeof value === 'object' && value !== null && !Array.isArray(value), `${name} must be an object.`);
  return value as Input;
}

function text(value: unknown, name: string, max: number, lines = false): string {
  check(typeof value === 'string' && value.length <= max, `${name} must be text of at most ${max} characters.`);
  check(lines || !/[\r\n]/.test(value), `${name} must be one line.`);
  return value;
}

function integer(value: unknown, name: string, min: number, max: number): number {
  check(Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max, `${name} is out of range.`);
  return value as number;
}

function optional<T>(value: unknown, read: (value: unknown) => T): T | null {
  return value === null || value === undefined ? null : read(value);
}

const amount = (value: unknown, name: string) => optional(value, (v) => integer(v, name, -MAX_MINOR, MAX_MINOR));

function sha256(value: unknown, name: string): string {
  check(typeof value === 'string' && /^[0-9a-f]{64}$/.test(value), `${name} must be a SHA-256.`);
  return value;
}

function id(value: unknown, name: string): string {
  check(isId(value), `${name} must be an ID.`);
  return value;
}

function list(value: unknown, name: string, max: number): unknown[] {
  check(Array.isArray(value) && value.length <= max, `${name} must be a list of at most ${max}.`);
  return value;
}

export function readName(value: unknown): string {
  const name = text(value, 'Name', 120).trim();
  check(name !== '', 'Enter a name.');
  return name;
}

export function readDate(value: unknown): string {
  check(typeof value === 'string' && parseIsoPurchaseDate(value) !== null, 'Purchase date must be a real date.');
  return value;
}

function readTime(value: unknown): string {
  check(typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value), 'Purchase time must be a time.');
  return value;
}

export function isKind(value: unknown): value is ReceiptKind {
  return KINDS.includes(value as ReceiptKind);
}

export function readFields(input: Input): ReceiptFields {
  const { currency } = input;
  const totalMinor = amount(input.totalMinor, 'Total');
  // Left out by receipts that were scanned before returns were marked.
  const kind = input.kind ?? ((totalMinor ?? 0) < 0 ? 'return' : 'purchase');
  check(isKind(kind), 'Unknown kind of receipt.');
  check(typeof currency === 'string' && /^[A-Z]{3}$/.test(currency), 'Currency must be a three-letter code.');
  return {
    merchant: text(input.merchant, 'Merchant', 120).trim(),
    purchaseDate: optional(input.purchaseDate, readDate),
    purchaseTime: optional(input.purchaseTime, readTime),
    currency,
    totalMinor,
    subtotalMinor: amount(input.subtotalMinor, 'Subtotal'),
    taxMinor: amount(input.taxMinor, 'Tax'),
    storeNumber: text(input.storeNumber, 'Store number', 40).trim(),
    // Left out by receipts that were scanned before these existed.
    address: text(input.address ?? '', 'Address', 200).trim(),
    categoryId: optional(input.categoryId, (v) => id(v, 'Category')),
    fuelMinor: optional(input.fuelMinor, (v) => integer(v, 'Fuel amount', 1, MAX_MINOR)),
    gallonsMilli: optional(input.gallonsMilli, (v) => integer(v, 'Gallons', 1, 10_000_000)),
    gallonPriceMilli: optional(input.gallonPriceMilli, (v) => integer(v, 'Price per gallon', 1, 1_000_000)),
    notes: text(input.notes, 'Notes', 10_000, true),
    kind,
  };
}

function readItem(value: unknown): ReceiptItem {
  const input = record(value, 'Item');
  check(typeof input.suggested === 'boolean', 'An item must say whether its name was suggested.');
  const name = text(input.name, 'Item name', 120).trim();
  const printed = text(input.text, 'Printed item', 200).trim();
  check(name !== '' || printed !== '', 'An item needs a name.');
  return {
    text: printed || name,
    code: text(input.code, 'Item code', 40).trim(),
    name,
    suggested: input.suggested && name !== '',
    quantityMilli: integer(input.quantityMilli, 'Quantity', 1, 1_000_000_000),
    unit: text(input.unit, 'Unit', 8).trim(),
    minor: amount(input.minor, 'Item price'),
  };
}

export const readItems = (value: unknown): ReceiptItem[] => list(value, 'Items', MAX_ITEMS).map(readItem);

/** What to look up names for. */
export const readShorthand = (value: unknown): Pick<ReceiptItem, 'text' | 'code'>[] =>
  list(value, 'Items', MAX_ITEMS).map((entry) => {
    const input = record(entry, 'Item');
    return { text: text(input.text, 'Printed item', 200).trim(), code: text(input.code, 'Item code', 40).trim() };
  });

export const readMerchant = (value: unknown): string => text(value, 'Merchant', 120).trim();

export function readAlias(input: Input): string | undefined {
  return input.alias === undefined ? undefined : text(input.alias, 'Printed name', 120).trim() || undefined;
}

function readSource(value: unknown): SourceInfo {
  const input = record(value, 'Source');
  return {
    id: id(input.id, 'Source'),
    sha256: sha256(input.sha256, 'Source hash'),
    name: text(input.name, 'File name', 255),
    mime: text(input.mime, 'File type', 100),
    bytes: integer(input.bytes, 'File size', 0, 2 ** 40),
  };
}

function readCrop(value: unknown): NonNullable<ReceiptFile['crop']> {
  const crop = record(value, 'Crop');
  const pixel = (n: unknown) => integer(n, 'Crop', 0, 100_000);
  const rotation = integer(crop.rotation, 'Rotation', 0, 270);
  check(rotation % 90 === 0, 'Rotation must be a quarter turn.');
  return { x: pixel(crop.x), y: pixel(crop.y), width: pixel(crop.width), height: pixel(crop.height), rotation };
}

function readFile(value: unknown): ReceiptFile {
  const input = record(value, 'File');
  const kind = input.kind as ReceiptFile['kind'];
  check(FILE_KINDS.includes(kind), 'Unknown kind of file.');
  check(input.mime === MIME[kind], 'Unsupported file type.');
  const size = (v: unknown, name: string) => optional(v, (n) => integer(n, name, 1, 100_000));
  return {
    id: id(input.id, 'File'),
    kind,
    page: integer(input.page, 'Page', 0, 99),
    part: integer(input.part, 'Part', 0, 99),
    sha256: sha256(input.sha256, 'File hash'),
    mime: MIME[kind],
    bytes: integer(input.bytes, 'File size', 1, MAX_FILE_BYTES),
    width: size(input.width, 'Width'),
    height: size(input.height, 'Height'),
    sourceId: optional(input.sourceId, (v) => id(v, 'Source')),
    sourcePage: integer(input.sourcePage, 'Source page', 0, 9999),
    crop: optional(input.crop, readCrop),
  };
}

export function readNewReceipt(input: Input): NewReceipt {
  const sources = list(input.sources, 'Sources', 20).map(readSource);
  const files = list(input.files, 'Files', MAX_FILES).map(readFile);
  check(files.some((file) => file.kind === 'archive'), 'A receipt needs at least one picture.');
  check(new Set(files.map((file) => file.id)).size === files.length, 'Two files have the same ID.');
  const known = new Set(sources.map((source) => source.id));
  check(files.every((file) => file.sourceId === null || known.has(file.sourceId)), 'A file names an unknown source.');
  const recognition = record(input.recognition, 'Recognition');
  check(JSON.stringify(recognition).length <= 20_000, 'Recognition details are too long.');
  const alias = readAlias(input);
  return {
    ...readFields(input),
    // Left out by receipts that were scanned before items were read.
    items: readItems(input.items ?? []),
    merchantText: text(input.merchantText, 'Printed name', 200),
    ...(alias ? { alias } : {}),
    ocrText: text(input.ocrText, 'Receipt text', 200_000, true),
    recognition,
    sources,
    files,
  };
}
