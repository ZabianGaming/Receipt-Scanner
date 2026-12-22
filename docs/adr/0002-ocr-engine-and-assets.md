# ADR 0002 — OCR engine and self-hosted assets

Status: accepted (2026-12-21)

## Context

The spec requires OCR on the user's device, with no paid or third-party recognition service and no receipt data leaving the device for recognition. By default Tesseract.js fetches its worker, WASM core and language model from the jsDelivr CDN, which would reveal usage to a third party and break offline scanning.

## Decision

- **Tesseract.js 7.0.0** is the only v1 engine, behind the `OcrEngine` contract in `@receipts/ocr-core`. The adapter is `@receipts/ocr-tesseract`.
- **LSTM-only mode** (`OEM 1`), the library default. It loads the smaller `*-lstm` cores and the `4.0.0_best_int` English model.
- **Same-origin assets.** `scripts/copy-assets.mjs <dest>` writes:
  ```text
  <dest>/7.0.0/worker.min.js
  <dest>/7.0.0/core/tesseract-core{,-simd,-relaxedsimd}-lstm.wasm.js   (~3.9 MB each; one is loaded, chosen by SIMD support)
  <dest>/7.0.0/lang/eng.traineddata.gz                                 (best_int)
  ```
  The engine always passes `workerPath`, `corePath` and `langPath` under the app's `assetBaseUrl` (a unit test asserts no `http(s):` path is passed). `workerBlobURL: false` keeps the worker a same-origin script, which is compatible with a strict CSP.
- **Caching.** The asset path is versioned, so the files can be cached as immutable. Tesseract.js also caches the traineddata in IndexedDB (`cacheMethod: 'write'`). The M2 PWA service worker will precache the versioned files for offline scanning.
- **Worker lifecycle.** The worker starts lazily on `initialize()` and is reused for sequential scans. Cancelling terminates the worker, and the next scan re-creates it. `dispose()` is idempotent and never touches drafts or receipts.
- **Input.** The adapter passes the prepared PNG derivative as bytes. The original upload is never given to OCR.

## Licenses

tesseract.js and tesseract.js-core are Apache-2.0. @tesseract.js-data/eng is MIT (packaging of the Apache-2.0 tessdata models).

## Consequences

- First use downloads about 4 MB of WASM plus the model (a few MB) from our own origin; scanning works offline afterwards. This must be explained in the UI (M2).
- The Phase 0 report measures init time and memory on iPhone. If they are unacceptable, an alternative engine plugs into the same registry (M7) without changing the parser or domain.
