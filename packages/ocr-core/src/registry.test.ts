import { describe, expect, test } from 'vitest';
import type { OcrEngine, OcrEngineFactory } from './engine.ts';
import { OcrEngineRegistry } from './registry.ts';

function fakeFactory(id: string): OcrEngineFactory {
  return {
    id,
    label: `Fake ${id}`,
    create: () =>
      ({
        id,
        version: '0',
        capabilities: { languages: ['eng'], layout: false, wordConfidence: false },
        initialize: async () => {},
        recognize: async () => {
          throw new Error('unused');
        },
        dispose: async () => {},
      }) satisfies OcrEngine,
  };
}

describe('OcrEngineRegistry', () => {
  test('rejects duplicate ids', () => {
    const r = new OcrEngineRegistry();
    r.register(fakeFactory('a'));
    expect(() => r.register(fakeFactory('a'))).toThrow(/already registered/);
  });
  test('rejects unknown ids', () => {
    expect(() => new OcrEngineRegistry().create('missing')).toThrow(/unknown OCR engine/);
  });
  test('lists in registration order', () => {
    const r = new OcrEngineRegistry();
    r.register(fakeFactory('b'));
    r.register(fakeFactory('a'));
    expect(r.list()).toEqual([
      { id: 'b', label: 'Fake b' },
      { id: 'a', label: 'Fake a' },
    ]);
  });
  test('creates a fresh engine per call', () => {
    const r = new OcrEngineRegistry();
    r.register(fakeFactory('a'));
    const e1 = r.create('a');
    expect(e1.id).toBe('a');
    expect(r.create('a')).not.toBe(e1);
  });
});
