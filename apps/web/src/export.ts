import type { ReceiptDetail } from '@receipts/api/types';
import { ARCHIVE_FORMAT, ARCHIVE_VERSION, imagePath, plainAmount, toCsv, ZipWriter } from '@receipts/archive-format';
import { sha256Hex } from '@receipts/domain';
import { api } from './api.ts';
import { KIND_NAMES, milliText } from './format.ts';

/** Collects finished parts on disk, so a large export doesn't have to fit in memory. */
class Parts {
  #parts: BlobPart[] = [];
  #size = 0;
  #blobs: Blob[] = [];

  add(parts: Uint8Array[]): void {
    for (const part of parts) {
      this.#parts.push(part as Uint8Array<ArrayBuffer>);
      this.#size += part.length;
    }
    if (this.#size > 8 * 1024 * 1024) this.#flush();
  }
  #flush(): void {
    this.#blobs.push(new Blob(this.#parts));
    this.#parts = [];
    this.#size = 0;
  }
  finish(type: string): Blob {
    this.#flush();
    return new Blob(this.#blobs, { type });
  }
}

export interface ExportResult {
  file: Blob;
  receipts: number;
  pictures: number;
}

/** Makes one ZIP with every picture exactly as stored, readable tables, and complete records. */
export async function exportEverything(onProgress: (text: string) => void): Promise<ExportResult> {
  onProgress('Collecting the records…');
  const receipts: ReceiptDetail[] = [];
  let after: number | null = 0;
  while (after !== null) {
    const page: { receipts: ReceiptDetail[]; next: number | null } = await api.exportPage(after);
    receipts.push(...page.receipts);
    after = page.next;
  }
  const [merchants, categories, products] = await Promise.all([api.merchants(), api.categories(), api.products()]);
  const zip = new ZipWriter();
  const parts = new Parts();
  const files: { path: string; sha256: string; bytes: number; mime: string; receiptId?: string; fileId?: string }[] = [];
  const text = async (path: string, content: string, mime: string) => {
    const bytes = new TextEncoder().encode(content);
    files.push({ path, sha256: await sha256Hex(bytes), bytes: bytes.length, mime });
    parts.add(zip.add(path, bytes));
  };

  const total = receipts.reduce((sum, receipt) => sum + receipt.files.length, 0);
  let done = 0;
  let pictures = 0;
  const paths = new Map<string, string[]>();
  for (const receipt of receipts) {
    let number = 0;
    const own: string[] = [];
    for (const file of receipt.files) {
      onProgress(`Downloading file ${++done} of ${total}…`);
      const bytes = new Uint8Array(await (await api.file(file.id)).arrayBuffer());
      if ((await sha256Hex(bytes)) !== file.sha256) throw new Error(`A file of the ${receipt.merchant || 'unknown'} receipt doesn't match its record. Try the export again.`);
      let path: string;
      if (file.kind === 'archive') {
        path = imagePath(receipt, ++number);
        own.push(path);
        pictures += 1;
      } else path = file.kind === 'ocr' ? `ocr/${receipt.id}.json` : `previews/${receipt.id}.jpg`;
      files.push({ path, sha256: file.sha256, bytes: bytes.length, mime: file.mime, receiptId: receipt.id, fileId: file.id });
      parts.add(zip.add(path, bytes));
    }
    paths.set(receipt.id, own);
  }

  onProgress('Finishing…');
  await text(
    'receipts.csv',
    toCsv(
      ['Date', 'Time', 'Merchant', 'Total', 'Currency', 'Subtotal', 'Tax', 'Type', 'Category', 'Fuel amount', 'Gallons', 'Price per gallon', 'Store number', 'Address', 'Notes', 'In trash', 'Pictures', 'ID'],
      receipts.map((r) => [
        r.purchaseDate, r.purchaseTime, r.merchant, plainAmount(r.totalMinor), r.currency, plainAmount(r.subtotalMinor), plainAmount(r.taxMinor),
        KIND_NAMES[r.kind], r.category, plainAmount(r.fuelMinor), r.gallonsMilli === null ? '' : milliText(r.gallonsMilli), r.gallonPriceMilli === null ? '' : milliText(r.gallonPriceMilli),
        r.storeNumber, r.address, r.notes, r.deletedAt ? 'yes' : '', paths.get(r.id)!.join('; '), r.id,
      ]),
    ),
    'text/csv',
  );
  await text(
    'items.csv',
    toCsv(
      ['Date', 'Merchant', 'Item', 'Printed as', 'Code', 'Quantity', 'Unit', 'Price', 'Currency', 'Name confirmed', 'Receipt ID'],
      receipts.flatMap((r) => r.items.map((item) => [
        r.purchaseDate, r.merchant, item.name || item.text, item.text, item.code, String(item.quantityMilli / 1000), item.unit, plainAmount(item.minor), r.currency,
        item.name && !item.suggested ? 'yes' : '', r.id,
      ])),
    ),
    'text/csv',
  );
  await text('archive.jsonl', receipts.map((receipt) => JSON.stringify(receipt) + '\n').join(''), 'application/x-ndjson');
  await text('merchants.json', JSON.stringify(merchants, null, 2), 'application/json');
  await text('categories.json', JSON.stringify(categories, null, 2), 'application/json');
  await text('products.json', JSON.stringify(products, null, 2), 'application/json');
  const manifest = {
    format: ARCHIVE_FORMAT, version: ARCHIVE_VERSION, exportedAt: new Date().toISOString(),
    counts: { receipts: receipts.length, merchants: merchants.length, files: files.length }, files,
  };
  parts.add(zip.add('manifest.json', new TextEncoder().encode(JSON.stringify(manifest, null, 2))));
  parts.add(zip.finish());
  return { file: parts.finish('application/zip'), receipts: receipts.length, pictures };
}
