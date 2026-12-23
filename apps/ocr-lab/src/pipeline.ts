import { purchaseDateToIso, sha256Hex, type PurchaseDate } from '@receipts/domain';
import { DecodeError, makeArchiveCopy, prepareForOcr, type PreprocessVariant } from '@receipts/image-processing';
import { recognizeReceipt, type MerchantCatalog } from '@receipts/merchant-profiles';
import type { OcrEngine } from '@receipts/ocr-core';
import type { Stage } from '@receipts/ocr-eval';
import { medianCharWidth, textAgreement, type ArchiveRun, type LabRunRecord } from './report.ts';

export interface PipelineContext {
  engine: OcrEngine;
  variant: PreprocessVariant;
  catalog: MerchantCatalog;
  scanDate: PurchaseDate;
  signal?: AbortSignal;
  onStage?: (stage: Stage | 'hash' | 'archive' | 'done') => void;
  /** Also make the archive copy (ADR 0004) and read it again, to compare with the original. */
  archive?: boolean;
  /** Receives the archive JPEG so the page can show it; it is not part of the exported record. */
  onArchive?: (blob: Blob) => void;
  /** Called once before the first recognize; its duration is reported as ocrInitMs. */
  ensureEngine: () => Promise<number>;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Runs hash → decode/preprocess → OCR → parse for one file. Never throws. */
export async function runPipeline(file: File, ctx: PipelineContext): Promise<LabRunRecord> {
  const start = performance.now();
  const record: LabRunRecord = {
    file: file.name,
    merchantKey: null,
    date: null,
    totalMinor: null,
    ocrText: '',
    timings: {},
    sha256: '',
    bytes: file.size,
    mime: file.type,
    decoded: { width: 0, height: 0 },
    variant: ctx.variant,
    recognition: null,
    ocr: null,
  };
  let stage: Stage = 'decode';
  try {
    ctx.onStage?.('hash');
    const t0 = performance.now();
    // Hash the original bytes exactly as received; the File is never modified.
    record.sha256 = await sha256Hex(await file.arrayBuffer());
    record.timings.hashMs = performance.now() - t0;

    ctx.onStage?.('decode');
    stage = 'decode';
    const prepared = await prepareForOcr(file, ctx.variant).catch((e: unknown) => {
      if (!(e instanceof DecodeError)) stage = 'preprocess';
      throw e;
    });
    record.decoded = prepared.decoded;
    record.timings.decodeMs = prepared.decodeMs;
    record.timings.preprocessMs = prepared.preprocessMs;

    stage = 'ocr';
    ctx.onStage?.('ocr');
    record.timings.ocrInitMs = await ctx.ensureEngine();
    const t1 = performance.now();
    const ocr = await ctx.engine.recognize(prepared, ctx.signal ? { signal: ctx.signal } : {});
    record.timings.ocrMs = performance.now() - t1;
    record.ocr = ocr;
    record.ocrText = ocr.text;
    const charPx = medianCharWidth(ocr);
    record.charPx = {
      ocr: charPx,
      capture: charPx === null ? null : (charPx * prepared.source.width) / prepared.decoded.width,
    };

    stage = 'parser';
    ctx.onStage?.('parser');
    const t2 = performance.now();
    const recognition = recognizeReceipt(ocr, ctx.catalog, { scanDate: ctx.scanDate });
    record.timings.parseMs = performance.now() - t2;
    record.recognition = recognition;
    record.merchantKey = recognition.merchant.merchantKey;
    record.date = recognition.parse.date.value ? purchaseDateToIso(recognition.parse.date.value.date) : null;
    record.totalMinor = recognition.parse.total.value?.minor ?? null;
  } catch (e) {
    record.error = { stage, message: message(e) };
  }
  if (ctx.archive && !record.error && !ctx.signal?.aborted) record.archive = await runArchive(file, record.ocrText, ctx);
  record.timings.totalMs = performance.now() - start;
  ctx.onStage?.('done');
  return record;
}

/** Makes the archive copy and runs the same OCR + parse on it. Never throws. */
async function runArchive(file: File, originalText: string, ctx: PipelineContext): Promise<ArchiveRun> {
  const run: ArchiveRun = {
    bytes: 0,
    width: 0,
    height: 0,
    cropped: false,
    capped: false,
    cropConfidence: null,
    merchantKey: null,
    date: null,
    totalMinor: null,
    ocrText: '',
    timings: {},
  };
  let stage: Stage = 'preprocess';
  try {
    ctx.onStage?.('archive');
    const copy = await makeArchiveCopy(file);
    Object.assign(run, {
      bytes: copy.blob.size,
      width: copy.width,
      height: copy.height,
      cropped: copy.cropped,
      capped: copy.capped,
      cropConfidence: copy.cropConfidence,
    });
    run.timings.archiveMs = copy.ms;
    ctx.onArchive?.(copy.blob);
    const prepared = await prepareForOcr(copy.blob, ctx.variant);
    stage = 'ocr';
    const t0 = performance.now();
    const ocr = await ctx.engine.recognize(prepared, ctx.signal ? { signal: ctx.signal } : {});
    run.timings.ocrMs = performance.now() - t0;
    run.ocrText = ocr.text;
    const charPx = medianCharWidth(ocr);
    // OCR may read a bounded version of the copy; convert back to archive-copy pixels.
    run.charPx = charPx === null ? null : (charPx * copy.width) / prepared.width;
    run.textAgreement = textAgreement(originalText, ocr.text);
    stage = 'parser';
    const recognition = recognizeReceipt(ocr, ctx.catalog, { scanDate: ctx.scanDate });
    run.merchantKey = recognition.merchant.merchantKey;
    run.date = recognition.parse.date.value ? purchaseDateToIso(recognition.parse.date.value.date) : null;
    run.totalMinor = recognition.parse.total.value?.minor ?? null;
  } catch (e) {
    run.error = { stage, message: message(e) };
  }
  return run;
}
