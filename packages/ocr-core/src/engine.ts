import type { NormalizedOcrDocument } from '@receipts/domain';

/** An OCR-ready derivative image (PNG). The original upload is never passed to OCR. */
export interface PreparedReceiptImage {
  pageIndex: number;
  width: number;
  height: number;
  data: Blob;
}

export interface OcrOptions {
  languages: string[];
  /** Same-origin base URL for engine assets (worker, WASM, language data). */
  assetBaseUrl: string;
}

export interface OcrProgress {
  stage: 'loading' | 'initializing' | 'recognizing';
  /** 0..1 */
  progress: number;
}

export interface OcrEngine {
  readonly id: string;
  readonly version: string;
  readonly capabilities: Readonly<{
    languages: string[];
    layout: boolean;
    wordConfidence: boolean;
  }>;
  initialize(options: OcrOptions): Promise<void>;
  /** `scattered` finds text anywhere, such as a logo, instead of assuming a page of lines. */
  recognize(
    input: PreparedReceiptImage,
    options: { signal?: AbortSignal; onProgress?: (p: OcrProgress) => void; scattered?: boolean },
  ): Promise<NormalizedOcrDocument>;
  dispose(): Promise<void>;
}

export interface OcrEngineFactory {
  id: string;
  label: string;
  create(): OcrEngine;
}

export class OcrCancelledError extends Error {
  override name = 'OcrCancelledError';
  constructor(message = 'OCR cancelled') {
    super(message);
  }
}

export class OcrInitError extends Error {
  override name = 'OcrInitError';
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
  }
}
