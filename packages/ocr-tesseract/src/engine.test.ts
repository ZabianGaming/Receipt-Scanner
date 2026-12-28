import { OcrCancelledError, OcrInitError, type PreparedReceiptImage } from '@receipts/ocr-core';
import { describe, expect, test, vi } from 'vitest';
import raw from '../test/raw-stub.json' with { type: 'json' };
import { createTesseractEngine, type CreateWorkerFn, type TesseractWorkerLike } from './engine.ts';

const image: PreparedReceiptImage = { pageIndex: 0, width: 400, height: 1000, data: new Blob([new Uint8Array([1, 2, 3])]) };
const OPTIONS = { languages: ['eng'], assetBaseUrl: '/ocr/tesseract/7.0.0' };

function fakeWorkers(recognize?: TesseractWorkerLike['recognize']) {
  const workers: { setParameters: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn> }[] = [];
  const calls: Parameters<CreateWorkerFn>[] = [];
  const createWorker: CreateWorkerFn = async (...args) => {
    calls.push(args);
    const w = {
      recognize: recognize ?? (async () => ({ data: raw })),
      setParameters: vi.fn(async () => {}),
      terminate: vi.fn(async () => {}),
    };
    workers.push(w);
    return w;
  };
  return { createWorker, workers, calls };
}

describe('tesseract engine', () => {
  test('refuses to recognize before initialize', async () => {
    const engine = createTesseractEngine({ createWorker: fakeWorkers().createWorker });
    await expect(engine.recognize(image, {})).rejects.toThrow(/not initialized/);
  });

  test('reuses one worker across sequential scans', async () => {
    const f = fakeWorkers();
    const engine = createTesseractEngine({ createWorker: f.createWorker });
    await engine.initialize(OPTIONS);
    const doc = await engine.recognize(image, {});
    await engine.recognize(image, {});
    expect(f.calls).toHaveLength(1);
    expect(doc.engine.id).toBe('tesseract');
    expect(doc.pages[0]!.lines[0]!.text).toBe('THE HOME DEPOT');
    expect(doc.text).toBe('THE HOME DEPOT\nTOTAL 87.52\n');
  });

  test('looks for scattered text only when asked, and then reads pages as before', async () => {
    const f = fakeWorkers();
    const engine = createTesseractEngine({ createWorker: f.createWorker });
    await engine.initialize(OPTIONS);
    for (const scattered of [false, true, true, false, false]) await engine.recognize(image, { scattered });
    expect(f.workers[0]!.setParameters.mock.calls).toEqual([[{ tessedit_pageseg_mode: '11' }], [{ tessedit_pageseg_mode: '6' }]]);
  });

  test('cancelling terminates the worker and the next scan starts a new one', async () => {
    let release!: () => void;
    let recognizeCalls = 0;
    const f = fakeWorkers(
      () =>
        new Promise((resolve) => {
          recognizeCalls += 1;
          release = () => resolve({ data: raw });
        }),
    );
    const engine = createTesseractEngine({ createWorker: f.createWorker });
    await engine.initialize(OPTIONS);
    const ac = new AbortController();
    const pending = engine.recognize(image, { signal: ac.signal });
    await vi.waitFor(() => expect(recognizeCalls).toBe(1));
    ac.abort();
    await expect(pending).rejects.toBeInstanceOf(OcrCancelledError);
    expect(f.workers[0]!.terminate).toHaveBeenCalled();
    release();
    const next = engine.recognize(image, {});
    await vi.waitFor(() => expect(recognizeCalls).toBe(2));
    expect(f.calls).toHaveLength(2);
    release();
    await expect(next).resolves.toBeTruthy();
  });

  test('an already-aborted signal rejects without recognizing', async () => {
    const engine = createTesseractEngine({ createWorker: fakeWorkers().createWorker });
    await engine.initialize(OPTIONS);
    const ac = new AbortController();
    ac.abort();
    await expect(engine.recognize(image, { signal: ac.signal })).rejects.toBeInstanceOf(OcrCancelledError);
  });

  test('wraps worker creation failures', async () => {
    const engine = createTesseractEngine({
      createWorker: async () => {
        throw new Error('wasm blocked');
      },
    });
    await expect(engine.initialize(OPTIONS)).rejects.toBeInstanceOf(OcrInitError);
  });

  test('all asset paths stay under assetBaseUrl', async () => {
    const f = fakeWorkers();
    const engine = createTesseractEngine({ createWorker: f.createWorker });
    await engine.initialize(OPTIONS);
    const opts = f.calls[0]![2];
    for (const key of ['workerPath', 'corePath', 'langPath'] as const) {
      expect(String(opts[key])).toMatch(/^\/ocr\/tesseract\/7\.0\.0\//);
    }
    expect(JSON.stringify(opts)).not.toMatch(/https?:/);
    expect(opts.gzip).toBe(true);
  });

  test('dispose is idempotent', async () => {
    const f = fakeWorkers();
    const engine = createTesseractEngine({ createWorker: f.createWorker });
    await engine.initialize(OPTIONS);
    await engine.dispose();
    await engine.dispose();
    expect(f.workers[0]!.terminate).toHaveBeenCalledTimes(1);
  });

  test('reports progress from the worker logger', async () => {
    const f = fakeWorkers();
    let logger: ((m: { status: string; progress: number }) => void) | undefined;
    const engine = createTesseractEngine({
      createWorker: async (...args) => {
        logger = args[2].logger as typeof logger;
        return f.createWorker(...args);
      },
    });
    await engine.initialize(OPTIONS);
    const seen: string[] = [];
    const p = engine.recognize(image, { onProgress: (e) => seen.push(`${e.stage}:${e.progress}`) });
    logger?.({ status: 'recognizing text', progress: 0.5 });
    await p;
    expect(seen).toContain('recognizing:0.5');
  });
});

test('TESSERACT_JS_VERSION matches the installed tesseract.js', async () => {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const { TESSERACT_JS_VERSION } = await import('./engine.ts');
  expect(require('tesseract.js/package.json').version).toBe(TESSERACT_JS_VERSION);
});
