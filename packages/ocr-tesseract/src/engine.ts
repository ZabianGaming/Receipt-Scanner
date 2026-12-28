import type { NormalizedOcrDocument } from '@receipts/domain';
import {
  OcrCancelledError,
  OcrInitError,
  type OcrEngine,
  type OcrEngineFactory,
  type OcrOptions,
  type OcrProgress,
  type PreparedReceiptImage,
} from '@receipts/ocr-core';
// Not loaded on demand: an open page would ask for a file that an update has removed.
import { createWorker } from 'tesseract.js';
import { mapTesseractPage, type TesseractPageLike } from './map.ts';

export const TESSERACT_ENGINE_ID = 'tesseract';
/** Must equal the pinned tesseract.js version (checked by a test). */
export const TESSERACT_JS_VERSION = '7.0.0';
/** LSTM-only engine mode; uses the smaller *-lstm cores and best_int models. */
const OEM_LSTM_ONLY = 1;
/** Page segmentation: one block of lines (the default), or any text wherever it is. */
const LAYOUT = { page: '6', scattered: '11' };
export const TESSERACT_MODEL = '4.0.0_best_int';

export interface TesseractWorkerLike {
  recognize(image: Uint8Array, options?: object, output?: object): Promise<{ data: TesseractPageLike }>;
  setParameters(params: Record<string, string>): Promise<unknown>;
  terminate(): Promise<unknown>;
}

export type CreateWorkerFn = (
  langs: string[],
  oem: number,
  options: Record<string, unknown>,
) => Promise<TesseractWorkerLike>;

export interface TesseractEngineDeps {
  createWorker?: CreateWorkerFn;
  now?: () => number;
  /** Override asset path options (Node tests use local files and the bundled core). */
  workerOptions?: (assetBaseUrl: string) => Record<string, unknown>;
}

/** Browser layout written by scripts/copy-assets.mjs: <base>/{worker.min.js,core/,lang/}. */
export function browserAssetOptions(assetBaseUrl: string): Record<string, unknown> {
  const base = assetBaseUrl.replace(/\/$/, '');
  return { workerPath: `${base}/worker.min.js`, corePath: `${base}/core/`, langPath: `${base}/lang/`, workerBlobURL: false };
}

const defaultCreateWorker: CreateWorkerFn = (langs, oem, options) =>
  createWorker(langs, oem, options) as unknown as Promise<TesseractWorkerLike>;

function progressStage(status: string): OcrProgress['stage'] {
  if (status.includes('recogniz')) return 'recognizing';
  if (status.includes('loading')) return 'loading';
  return 'initializing';
}

class TesseractEngine implements OcrEngine {
  readonly id = TESSERACT_ENGINE_ID;
  readonly version = TESSERACT_JS_VERSION;
  readonly capabilities = { languages: ['eng'], layout: true, wordConfidence: true };

  #options: OcrOptions | null = null;
  #worker: Promise<TesseractWorkerLike> | null = null;
  #layout = LAYOUT.page;
  #onProgress: ((p: OcrProgress) => void) | undefined;
  readonly #createWorker: CreateWorkerFn;
  readonly #now: () => number;
  readonly #workerOptions: (base: string) => Record<string, unknown>;

  constructor(deps: TesseractEngineDeps) {
    this.#createWorker = deps.createWorker ?? defaultCreateWorker;
    this.#now = deps.now ?? (() => performance.now());
    this.#workerOptions = deps.workerOptions ?? browserAssetOptions;
  }

  async initialize(options: OcrOptions): Promise<void> {
    this.#options = options;
    await this.#ensureWorker();
  }

  #ensureWorker(): Promise<TesseractWorkerLike> {
    const options = this.#options;
    if (!options) return Promise.reject(new Error('Tesseract engine is not initialized'));
    if (!this.#worker) {
      this.#layout = LAYOUT.page;
      const created = this.#createWorker(options.languages, OEM_LSTM_ONLY, {
        ...this.#workerOptions(options.assetBaseUrl),
        gzip: true,
        logger: (m: { status: string; progress: number }) =>
          this.#onProgress?.({ stage: progressStage(m.status), progress: m.progress }),
      }).catch((cause: unknown) => {
        this.#worker = null;
        throw new OcrInitError(`Could not start Tesseract: ${cause instanceof Error ? cause.message : String(cause)}`, {
          cause,
        });
      });
      this.#worker = created;
    }
    return this.#worker;
  }

  async #terminate(): Promise<void> {
    const pending = this.#worker;
    this.#worker = null;
    if (!pending) return;
    try {
      await (await pending).terminate();
    } catch {
      // A worker that failed to start or already died has nothing to clean up.
    }
  }

  async recognize(
    input: PreparedReceiptImage,
    opts: { signal?: AbortSignal; onProgress?: (p: OcrProgress) => void; scattered?: boolean },
  ): Promise<NormalizedOcrDocument> {
    this.#onProgress = opts.onProgress;
    const { signal } = opts;
    if (signal?.aborted) throw new OcrCancelledError();
    if (!this.#options) throw new Error('Tesseract engine is not initialized');
    const options = this.#options;
    const start = this.#now();

    let onAbort: (() => void) | undefined;
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => {
        void this.#terminate();
        reject(new OcrCancelledError());
      };
      signal?.addEventListener('abort', onAbort, { once: true });
    });
    try {
      const work = (async () => {
        const worker = await this.#ensureWorker();
        const layout = opts.scattered ? LAYOUT.scattered : LAYOUT.page;
        if (layout !== this.#layout) {
          await worker.setParameters({ tessedit_pageseg_mode: layout });
          this.#layout = layout;
        }
        const bytes = new Uint8Array(await input.data.arrayBuffer());
        return worker.recognize(bytes, {}, { text: true, blocks: true });
      })();
      const { data } = await Promise.race([work, aborted]);
      const page = mapTesseractPage(data, input.pageIndex, { width: input.width, height: input.height });
      const warnings: string[] = [];
      if (page.lines.length === 0) warnings.push('no text recognized');
      const confidences = page.lines.map((l) => l.confidence ?? 0);
      if (confidences.length && confidences.reduce((a, b) => a + b, 0) / confidences.length < 0.5) {
        warnings.push('low OCR confidence');
      }
      return {
        schemaVersion: 1,
        engine: { id: this.id, version: this.version, model: `${options.languages.join('+')}-${TESSERACT_MODEL}` },
        language: options.languages.join('+'),
        pages: [page],
        text: data.text,
        durationMs: Math.round(this.#now() - start),
        warnings,
      };
    } finally {
      if (onAbort) signal?.removeEventListener('abort', onAbort);
      this.#onProgress = undefined;
    }
  }

  async dispose(): Promise<void> {
    await this.#terminate();
    this.#options = null;
  }
}

export function createTesseractEngine(deps: TesseractEngineDeps = {}): OcrEngine {
  return new TesseractEngine(deps);
}

export const tesseractFactory: OcrEngineFactory = {
  id: TESSERACT_ENGINE_ID,
  label: `Tesseract.js ${TESSERACT_JS_VERSION}`,
  create: () => createTesseractEngine(),
};
