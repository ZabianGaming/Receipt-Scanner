import type { OcrEngine, OcrEngineFactory } from './engine.ts';

/** Registry of installed OCR adapters. Adding an engine = registering one factory. */
export class OcrEngineRegistry {
  readonly #factories = new Map<string, OcrEngineFactory>();

  register(factory: OcrEngineFactory): void {
    if (this.#factories.has(factory.id)) throw new Error(`OCR engine "${factory.id}" is already registered`);
    this.#factories.set(factory.id, factory);
  }

  list(): { id: string; label: string }[] {
    return [...this.#factories.values()].map(({ id, label }) => ({ id, label }));
  }

  create(id: string): OcrEngine {
    const factory = this.#factories.get(id);
    if (!factory) throw new Error(`unknown OCR engine "${id}"`);
    return factory.create();
  }
}
