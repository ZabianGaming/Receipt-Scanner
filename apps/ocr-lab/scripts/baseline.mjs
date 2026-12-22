// Runs "Compare all" on the synthetic corpus in headless Chromium and/or WebKit and
// writes the exported results to docs/feasibility/results/.
// Usage: pnpm --filter @receipts/ocr-lab baseline [chromium|webkit ...]
import { mkdirSync, readdirSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from '@playwright/test';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const app = join(here, '..');
const images = join(app, '../../packages/fixtures/synthetic/images');
const outDir = join(app, '../../docs/feasibility/results');
mkdirSync(outDir, { recursive: true });
const browsers = { chromium, webkit };
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : ['chromium', 'webkit'];

process.env.LAB_HTTPS = '0';
const server = await createServer({ root: app, configFile: join(app, 'vite.config.ts'), server: { port: 5175, strictPort: true } });
await server.listen();
try {
  const pngs = readdirSync(images).filter((f) => f.endsWith('.png')).map((f) => join(images, f));
  for (const name of wanted) {
    const browser = await browsers[name].launch();
    const page = await browser.newPage();
    await page.goto('http://localhost:5175/');
    await page.getByLabel('Receipt images').setInputFiles(pngs);
    await page.getByLabel('Labels (labels.json)').setInputFiles(join(images, 'labels.json'));
    await page.getByLabel('Preprocessing').selectOption('all');
    await page.getByRole('button', { name: 'Run OCR' }).click();
    await page.getByText(/^Finished \d+ runs\.$/).waitFor({ timeout: 900_000 });
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export results JSON' }).click(),
    ]);
    const target = join(outDir, `desktop-${name}-synthetic.json`);
    copyFileSync(await download.path(), target);
    console.log(`${name}: ${target}`);
    await browser.close();
  }
} finally {
  await server.close();
}
