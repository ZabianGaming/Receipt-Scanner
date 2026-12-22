// Renders every synthetic receipt spec to a PNG and writes labels.json.
// Usage: pnpm --filter @receipts/fixtures render-images
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { renderReceiptHtml } from '../src/render.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'synthetic');
const outDir = join(root, 'images');
mkdirSync(outDir, { recursive: true });

const specs = readdirSync(root)
  .filter((f) => f.endsWith('.json') && f !== 'labels.json')
  .map((f) => JSON.parse(readFileSync(join(root, f), 'utf8')));

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 600, height: 800 } });
for (const spec of specs) {
  await page.setContent(renderReceiptHtml(spec));
  await page.locator('.stage').screenshot({ path: join(outDir, `${spec.id}.png`) });
}
await browser.close();

const labels = specs.map((s) => s.expected).sort((a, b) => a.file.localeCompare(b.file));
writeFileSync(join(outDir, 'labels.json'), JSON.stringify(labels, null, 2) + '\n');
console.log(`rendered ${specs.length} receipts to ${outDir}`);
