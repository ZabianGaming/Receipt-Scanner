import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

const IMAGES = join(import.meta.dirname, '../../../packages/fixtures/synthetic/images');
const pngs = readdirSync(IMAGES)
  .filter((f) => f.endsWith('.png'))
  .map((f) => join(IMAGES, f));

test('runs the synthetic corpus locally and exports results', async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const foreign: string[] = [];
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (!['blob:', 'data:'].includes(url.protocol) && url.origin !== origin) foreign.push(req.url());
  });

  await page.goto('/');
  await page.getByLabel('Receipt images').setInputFiles(pngs);
  await page.getByLabel('Labels (labels.json)').setInputFiles(join(IMAGES, 'labels.json'));
  await page.getByLabel('Preprocessing').selectOption('gray-contrast');
  await expect(page.getByLabel('Also test the archive copy')).toBeChecked();
  await page.getByRole('button', { name: 'Run OCR' }).click();

  const summary = page.getByTestId('summary');
  await expect(summary).toContainText(`n = ${pngs.length}`, { timeout: 540_000 });
  await expect(page.getByTestId('result-row')).toHaveCount(pngs.length);
  await expect(page.locator('[data-error-stage]')).toHaveCount(0);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export results JSON' }).click(),
  ]);
  const exported = JSON.parse(readFileSync((await download.path())!, 'utf8'));
  expect(exported.runs).toHaveLength(pngs.length);
  expect(exported.reports['gray-contrast'].n).toBe(pngs.length);
  expect(exported.engine.id).toBe('tesseract');

  // The archive copy (cropped, resized grayscale JPEG) is read again. The synthetic text is
  // smaller than the archive target (~16 vs ~24 px per character), so one receipt may flip;
  // the real check is the iPhone run on real receipts (ADR 0004).
  const archived = exported.reports['gray-contrast · archive copy'];
  expect(archived.n).toBe(pngs.length);
  expect(archived.allThree.correct).toBeGreaterThanOrEqual(exported.reports['gray-contrast'].allThree.correct - 1);
  expect(exported.archive).toMatchObject({ n: pngs.length, errors: 0 });
  await expect(summary).toContainText('Archive copy');

  // Character size: synthetic receipts measure ~16 px per character, so all are measured and
  // none is "too small" as captured or in the archive copy.
  expect(exported.resolution.n).toBe(pngs.length);
  expect(exported.resolution.capture['too small']).toBe(0);
  expect(exported.resolution.archive.ok + exported.resolution.archive.marginal).toBe(pngs.length);
  await expect(summary).toContainText('Character size');

  expect(foreign).toEqual([]);
});
