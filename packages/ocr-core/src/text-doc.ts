import type { NormalizedOcrDocument } from '@receipts/domain';

/** Wraps plain text as a single-page OCR document without layout (for tests and re-parsing). */
export function textToOcrDocument(text: string, opts: { engineId?: string } = {}): NormalizedOcrDocument {
  const lines = text === '' ? [] : text.split(/\r?\n/);
  return {
    schemaVersion: 1,
    engine: { id: opts.engineId ?? 'text', version: '1' },
    language: 'eng',
    pages: [
      {
        index: 0,
        width: 1,
        height: Math.max(1, lines.length),
        lines: lines.map((line) => ({
          text: line,
          words: line.split(/\s+/).filter(Boolean).map((w) => ({ text: w })),
        })),
      },
    ],
    text,
    durationMs: 0,
    warnings: [],
  };
}
