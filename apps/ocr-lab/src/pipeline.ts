import { purchaseDateToIso, sha256Hex, type PurchaseDate } from '@receipts/domain';
import { DecodeError, prepareForOcr, type PreprocessVariant } from '@receipts/image-processing';
import { recognizeReceipt, type MerchantCatalog } from '@receipts/merchant-profiles';
import type { OcrEngine } from '@receipts/ocr-core';
import type { Stage } from '@receipts/ocr-eval';
import type { LabRunRecord } from './report.ts';

export interface PipelineContext {
  engine: OcrEngine;
  variant: PreprocessVariant;
  catalog: MerchantCatalog;
  scanDate: PurchaseDate;
  signal?: AbortSignal;
  onStage?: (stage: Stage | 'hash' | 'done') => void;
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
  record.timings.totalMs = performance.now() - start;
  ctx.onStage?.('done');
  return record;
}
