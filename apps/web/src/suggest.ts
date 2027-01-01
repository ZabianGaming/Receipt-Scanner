import type { MerchantSummary, ReceiptFields, ReceiptItem } from '@receipts/api/types';
import { makePurchaseDate, purchaseDateToIso, type LocalTime, type NormalizedOcrDocument } from '@receipts/domain';
import { CATEGORY, compactMerchantText, recognizeReceipt, SEED_MERCHANTS, type MerchantRecord, type RecognitionResult } from '@receipts/merchant-profiles';
import { readability } from '@receipts/ocr-core';
import { type PrintedItem } from '@receipts/receipt-parser';
import { printedStoreNumber, readableName, titleCase } from './format.ts';
import type { Draft } from './store.ts';

/** Changes when pictures are looked at or read in a better way, so that waiting drafts are read again. */
export const READER_VERSION = 11;

const COMPASS = /\b(?:Ne|Nw|Se|Sw)\b/g;

function addressLine(address: RecognitionResult['parse']['address']): string {
  if (!address) return '';
  const street = titleCase(address.street).replace(COMPASS, (part) => part.toUpperCase());
  return [street, titleCase(address.city), `${address.state} ${address.zip}`.trim()].filter(Boolean).join(', ').slice(0, 200);
}

/** The built-in merchants plus the owner's, which win when both have the same name. */
export function merchantCatalog(own: MerchantSummary[]): MerchantRecord[] {
  const taken = new Set(own.flatMap((m) => [m.name, ...m.aliases]).map(compactMerchantText));
  const builtIn = new Map(SEED_MERCHANTS.map((seed) => [compactMerchantText(seed.canonicalName), seed]));
  return [
    ...own.map((m) => {
      const seed = builtIn.get(compactMerchantText(m.name));
      return { key: m.id, canonicalName: m.name, aliases: [...m.aliases, ...(seed?.aliases ?? [])], domains: seed?.domains ?? [], surveys: seed?.surveys ?? [], marks: seed?.marks ?? [], places: m.places ?? [] };
    }),
    ...[...builtIn].filter(([name]) => !taken.has(name)).map(([, seed]) => seed),
  ];
}

const pad = (n: number) => String(n).padStart(2, '0');
const printedTime = ({ hour, minute }: LocalTime) => `${pad(hour)}:${pad(minute)}`;

/** Turns what was recognized into suggested values, with a reason to check each doubtful one. */
function suggest({ merchant, confirmedName, parse }: RecognitionResult, catalog: MerchantRecord[]): Pick<Draft, 'fields' | 'doubts' | 'merchantText'> {
  const match = catalog.find((m) => m.key === merchant.merchantKey);
  const printed = confirmedName ?? parse.merchantText.value ?? '';
  const fields: ReceiptFields = {
    merchant: match?.canonicalName ?? readableName(printed).slice(0, 120),
    purchaseDate: parse.date.value ? purchaseDateToIso(parse.date.value.date) : null,
    purchaseTime: parse.date.value?.time ? printedTime(parse.date.value.time) : null,
    currency: parse.total.value?.currency ?? 'USD',
    totalMinor: parse.total.value?.minor ?? null,
    subtotalMinor: parse.subtotal.value?.minor ?? null,
    taxMinor: parse.tax.value?.minor ?? null,
    // When something else gave the store away, the printed line isn't its name.
    storeNumber: parse.storeNumber.value ?? printedStoreNumber(merchant.rawText ?? (match ? '' : printed)),
    address: addressLine(parse.address),
    categoryId: !parse.fuel && parse.mentionsFuel ? CATEGORY.gas : null,
    fuelMinor: parse.fuel?.minor ?? null,
    gallonsMilli: parse.fuel?.gallonsMilli ?? null,
    gallonPriceMilli: parse.fuel?.priceMilli ?? null,
    notes: '',
    kind: parse.kind,
  };
  const doubts: Draft['doubts'] = {};
  if (!fields.merchant) doubts.merchant = 'No merchant name was found.';
  else if (!match && !confirmedName) doubts.merchant = 'New merchant. Check the spelling.';
  else if (merchant.by === 'web') doubts.merchant = 'Recognized by a web address. Check the name.';
  else if (merchant.by === 'address') doubts.merchant = 'You were at this address before. Check the name.';
  if (!fields.purchaseDate) doubts.purchaseDate = 'No date was found.';
  else if (parse.date.confidence === 'low') doubts.purchaseDate = 'Check this date.';
  if (fields.totalMinor === null) doubts.totalMinor = 'No total was found.';
  else if (parse.total.confidence === 'low') doubts.totalMinor = 'Check this total.';
  else if (parse.warnings.includes('total does not equal subtotal + tax')) doubts.totalMinor = "The subtotal and tax don't add up to this total.";
  if (fields.categoryId) doubts.categoryId = "This looks like fuel, but the gallons and price couldn't be read. Check the category.";
  return { fields, doubts, merchantText: (merchant.rawText ?? printed).replace(/\s+/g, ' ').slice(0, 200) };
}

/** An item as it was read, still without its full name. */
export const toItem = ({ text, code, quantityMilli, unit, minor }: PrintedItem): ReceiptItem => ({ text: text.slice(0, 200), code: code.slice(0, 40), name: '', suggested: false, quantityMilli: Math.max(1, quantityMilli), unit, minor });

/** Fills in a draft from what was read, leaving everything the owner typed alone. */
export function applyReading(draft: Draft, doc: NormalizedOcrDocument, characterWidth: number | null, catalog: MerchantRecord[], now = new Date()): void {
  const scanDate = makePurchaseDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const result = recognizeReceipt(doc, { merchants: catalog, profiles: [] }, scanDate ? { scanDate } : {});
  const { fields, doubts, merchantText } = suggest(result, catalog);
  if (readability(characterWidth) === 'too small') doubts.picture = 'The print is very small. For a long receipt, take closer pictures of each section.';
  else if (!doc.text) doubts.picture = 'No text could be read. You can still save the picture and fill in the details.';
  for (const name of draft.typed) delete doubts[name];
  draft.fields = { ...fields, ...Object.fromEntries(draft.typed.map((name) => [name, draft.fields[name]])) };
  if (!draft.itemsTyped) {
    draft.items = result.parse.items.map(toItem);
    delete draft.namedFor;
  }
  draft.doubts = doubts;
  draft.merchantText = merchantText;
  draft.recognition = {
    engine: doc.engine,
    parser: result.parse.parserVersion,
    reader: READER_VERSION,
    durationMs: doc.durationMs,
    characterWidth: characterWidth === null ? null : Math.round(characterWidth * 10) / 10,
    merchant: { status: result.merchant.status, score: result.merchant.score, by: result.merchant.by },
    read: fields,
  };
}
