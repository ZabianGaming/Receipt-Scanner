import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..');
export const PURE_PACKAGES = ['domain', 'ocr-core', 'receipt-parser', 'merchant-profiles', 'ocr-eval', 'fixtures', 'archive-format'];
const FORBIDDEN = /^(react|react-dom|tesseract\.js|@cloudflare\/|@receipts\/(ocr-tesseract|image-processing))/;
const DOM_GLOBALS = /\b(document|window|HTMLCanvasElement|createImageBitmap|OffscreenCanvas)\b/;

function tsFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return tsFiles(p);
    return p.endsWith('.ts') ? [p] : [];
  });
}

function importSpecifiers(source: string): string[] {
  const re = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;
  return [...source.matchAll(re)].map((m) => m[1] ?? m[2] ?? m[3] ?? '');
}

describe('architecture boundaries', () => {
  test('pure packages import no platform modules', () => {
    const offenders: string[] = [];
    for (const pkg of PURE_PACKAGES) {
      for (const file of tsFiles(join(ROOT, 'packages', pkg, 'src'))) {
        const isTest = file.endsWith('.test.ts');
        for (const spec of importSpecifiers(readFileSync(file, 'utf8'))) {
          if (FORBIDDEN.test(spec) || (!isTest && spec.startsWith('node:'))) offenders.push(`${file}: ${spec}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  test('pure package sources reference no DOM globals', () => {
    const offenders: string[] = [];
    for (const pkg of PURE_PACKAGES) {
      for (const file of tsFiles(join(ROOT, 'packages', pkg, 'src'))) {
        if (file.endsWith('.test.ts')) continue;
        const code = readFileSync(file, 'utf8')
          .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
          .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, "''");
        if (DOM_GLOBALS.test(code)) offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });

  test('private fixtures are gitignored', () => {
    expect(() =>
      execFileSync('git', ['check-ignore', '-q', 'fixtures/private/x.jpg'], { cwd: ROOT }),
    ).not.toThrow();
  });
});
