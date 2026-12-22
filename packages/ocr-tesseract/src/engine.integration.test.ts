import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { validateOcrDocument } from '@receipts/ocr-core';
import { expect, test } from 'vitest';
import { createTesseractEngine } from './engine.ts';

const require = createRequire(import.meta.url);
const langPath = join(dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int');
const IMAGE = join(import.meta.dirname, '../../fixtures/synthetic/images/home-depot-basic.png');

function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

test('recognizes a synthetic receipt in Node with local assets', async () => {
  const bytes = new Uint8Array(readFileSync(IMAGE));
  const engine = createTesseractEngine({ workerOptions: () => ({ langPath, cacheMethod: 'none' }) });
  await engine.initialize({ languages: ['eng'], assetBaseUrl: 'unused' });
  try {
    const doc = await engine.recognize({ pageIndex: 0, ...pngSize(bytes), data: new Blob([bytes]) }, {});
    expect(validateOcrDocument(doc)).toEqual([]);
    expect(doc.text).toContain('HOME DEPOT');
    expect(doc.text).toContain('87.52');
    expect(doc.pages[0]!.lines.length).toBeGreaterThan(8);
  } finally {
    await engine.dispose();
  }
});
