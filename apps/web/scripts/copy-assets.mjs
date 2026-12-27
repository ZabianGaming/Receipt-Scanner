// Puts the text reader and PDF support files in public/ocr/, so nothing is loaded from another site.
import { execFileSync } from 'node:child_process';
import { cpSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '../public/ocr');
rmSync(out, { recursive: true, force: true });
execFileSync(process.execPath, [join(here, '../../../packages/ocr-tesseract/scripts/copy-assets.mjs'), join(out, 'tesseract')], { stdio: 'inherit' });

const pdf = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const { version } = JSON.parse(readFileSync(join(pdf, 'package.json'), 'utf8'));
for (const folder of ['wasm', 'standard_fonts', 'cmaps', 'iccs']) cpSync(join(pdf, folder), join(out, 'pdf', version, folder), { recursive: true });
