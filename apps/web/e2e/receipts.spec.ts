import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReceiptDetail, ReceiptPage } from '@receipts/api/types';
import { expect, test as base, type Page } from '@playwright/test';

const IMAGES = join(import.meta.dirname, '../../../packages/fixtures/synthetic/images');
const FILES = join(import.meta.dirname, 'fixtures');
const depot = join(IMAGES, 'home-depot-basic.png');
const lowes = join(IMAGES, 'lowes-basic.png');

interface Server {
  set(settings: { reset?: boolean; signedIn?: boolean; failUploads?: number; updated?: boolean }): Promise<void>;
  receipts(query?: string): Promise<ReceiptPage>;
  receipt(id: string): Promise<ReceiptDetail>;
  file(id: string): Promise<Buffer>;
}

const test = base.extend<{ server: Server; problems: string[] }>({
  server: [async ({ request }, use) => {
    const json = async (path: string) => (await request.get(`/receipts/api/${path}`)).json();
    const server: Server = {
      set: async (settings) => void (await request.post('/__test', { data: settings })),
      receipts: (query = '') => json(`receipts?${query}`),
      receipt: async (id) => (await json(`receipts/${id}`)).receipt,
      file: async (id) => (await request.get(`/receipts/api/files/${id}`)).body(),
    };
    await server.set({ reset: true });
    await use(server);
  }, { auto: true }],
  // Fails a test on any script error, blocked resource or request to another site.
  problems: [async ({ page, baseURL }, use) => {
    const problems: string[] = [];
    // iOS ignores a script that opens a file picker, unless it runs directly inside the tap.
    await page.addInitScript(() => {
      const click = HTMLInputElement.prototype.click;
      HTMLInputElement.prototype.click = function () {
        if (this.type !== 'file') click.call(this);
      };
    });
    page.on('pageerror', (error) => problems.push(`error: ${error.message}`));
    page.on('console', (message) => {
      if (/Content.Security.Policy|Refused to/i.test(message.text())) problems.push(message.text());
    });
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (/^https?:$/.test(url.protocol) && url.origin !== new URL(baseURL!).origin && url.hostname !== 'sign-in.example') problems.push(`request: ${url}`);
    });
    await use(problems);
    expect(problems).toEqual([]);
  }, { auto: true }],
});

/** Opens the list and waits until it also works offline. */
async function open(page: Page): Promise<void> {
  await page.goto('/receipts/');
  await expect(page.getByText('No receipts yet')).toBeVisible();
}

/** The visible button around a file control, which is what a finger taps. */
const picker = (page: Page, name: string) => page.locator('.picker').filter({ has: page.getByLabel(name) });

async function choose(page: Page, files: string[], button = 'Add receipt'): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await picker(page, button).click();
  await (await chooser).setFiles(files);
}

const field = (page: Page, name: string) => page.locator('#page').getByLabel(name, { exact: false }).first();
const saveButton = (page: Page) => page.getByRole('button', { name: /^Save (receipt|changes)$/ });
const openDetails = (page: Page) => page.locator('#page summary').getByText('Additional details').click();
const menu = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name }).click();
};

/** Saves the reviewed receipt and returns to the list. */
async function save(page: Page): Promise<void> {
  await saveButton(page).click();
  await expect(page.getByRole('heading', { name: 'Receipt saved', level: 1 })).toBeVisible();
  await page.locator('.bar .back').click();
}

/** Adds a receipt without changes and waits until `count` are saved. */
async function add(page: Page, file: string, count = 1): Promise<void> {
  await choose(page, [file]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await save(page);
  await expect(page.locator('#results .row')).toHaveCount(count);
}

test('a photo is read, checked, saved and shown', async ({ page, server }) => {
  await open(page);
  await choose(page, [depot]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await expect(field(page, 'Merchant')).toHaveValue('Home Depot');
  await expect(field(page, 'Date')).toHaveValue('2026-12-12');
  await expect(field(page, 'Total')).toHaveValue('87.52');
  await expect(page.locator('.doubt:not(:empty)')).toHaveCount(0);
  await expect(page.getByText('Read from receipt')).toBeVisible();
  await openDetails(page);
  await field(page, 'Notes').fill('Deck repair');
  await save(page);

  const row = page.locator('#results .row');
  await expect(row).toContainText('Home Depot');
  await expect(row).toContainText('$87.52');
  await expect(page.locator('#results h2')).toHaveText('December 2026');
  await expect(page.getByText('Not saved yet')).toBeHidden();

  const { receipts } = await server.receipts();
  const saved = await server.receipt(receipts[0]!.id);
  expect(saved).toMatchObject({ merchant: 'Home Depot', totalMinor: 8752, subtotalMinor: 8000, taxMinor: 752, notes: 'Deck repair', sources: [{ name: 'home-depot-basic.png' }] });
  expect(saved.sources[0]!.sha256).toBe(createHash('sha256').update(readFileSync(depot)).digest('hex'));
  expect(saved.files.map((f) => f.kind).sort()).toEqual(['archive', 'ocr', 'thumbnail']);
  for (const file of saved.files) expect(createHash('sha256').update(await server.file(file.id)).digest('hex')).toBe(file.sha256);
  expect(JSON.parse((await server.file(saved.files.find((f) => f.kind === 'ocr')!.id)).toString()).engine.id).toBe('tesseract');

  await row.click();
  await expect(page.locator('.total')).toHaveText('$87.52');
  await expect(page.getByText('Deck repair')).toBeVisible();
  const picture = page.locator('.picture-stack img');
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(saved.files.find((f) => f.kind === 'archive')!.width);
  await picture.click();
  await expect(page.locator('.viewer img')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.locator('.bar .back').click();
  await expect(page.locator('#list')).toBeVisible();
});

test('one tap on an add button opens the picker', async ({ page }) => {
  await open(page);
  const opens = async (name: string) => {
    const opened = page.waitForEvent('filechooser', { timeout: 5000 });
    await picker(page, name).click();
    const chooser = await opened;
    expect(chooser.isMultiple()).toBe(true);
    // A "capture" control would skip the phone's menu with the photo library and files.
    expect(await chooser.element().getAttribute('capture')).toBeNull();
    return chooser;
  };
  await (await opens('Add receipt')).setFiles(depot);
  await opens('Add photo');
});

test('a tap shows the picture at once, then a sharper one over it', async ({ page }) => {
  // Holds back the sharp picture, as a slow phone would.
  await page.addInitScript(() => {
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    const held: (() => void)[] = [];
    let holding = true;
    Object.assign(window, { release: () => { holding = false; held.forEach((run) => run()); } });
    HTMLCanvasElement.prototype.toBlob = function (done, ...rest) {
      toBlob.call(this, this.width > 510 && holding ? (blob) => held.push(() => done(blob)) : done, ...rest);
    };
  });
  await open(page);
  await choose(page, [join(FILES, 'long.jpg')]);
  await page.getByRole('button', { name: 'Stop and fill in by hand' }).click();
  await page.getByRole('button', { name: 'View picture 1' }).click();
  const images = page.locator('.viewer img');
  await expect(images).toHaveCount(1);
  const size = async () => (await images.first().boundingBox())!;
  const before = await size();
  expect(before.height).toBeGreaterThan(200);
  await page.evaluate(() => (window as unknown as { release(): void }).release());
  await expect(images).toHaveCount(2);
  expect(await images.last().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeGreaterThan(510);
  expect(await size()).toEqual(before);
  const over = (await images.last().boundingBox())!;
  expect(Math.abs(over.height - before.height)).toBeLessThan(1);
  const backgrounds = await page.locator('.full, .viewer, .viewer-picture, .viewer img').evaluateAll((all) => all.map((e) => getComputedStyle(e).backgroundColor));
  expect(backgrounds).not.toContain('rgb(255, 255, 255)');
});

test('every icon exists', async ({ page, request }) => {
  await open(page);
  const targets = await page.locator('use').evaluateAll((uses) => uses.map((use) => use.getAttribute('href')!));
  const source = async (path: string) => (await request.get(path)).text();
  const files: Record<string, string> = { '/icons.svg': await source('/icons.svg'), '/receipts/symbols.svg': await source('/receipts/symbols.svg') };
  const scripts = [...(await source('/receipts/')).matchAll(/src="([^"]+\.js)"/g)].map((match) => match[1]!);
  const code = (await Promise.all(scripts.map(source))).join();
  for (const [, name] of code.matchAll(/(?:icon: ?|\w+\()[`"]((?:r-)?[a-z]+(?:-[a-z0-9]+)*)[`"]/g)) {
    if (name!.startsWith('r-')) targets.push(`/receipts/symbols.svg#${name}`);
  }
  expect(targets.length).toBeGreaterThan(8);
  for (const target of targets) {
    const [file, id] = target.split('#') as [string, string];
    expect(files[file], target).toContain(`id="${id}"`);
  }
});

test('values typed while the receipt is being read are kept', async ({ page, server }) => {
  await open(page);
  await choose(page, [depot]);
  await field(page, 'Merchant').fill('My own name');
  await field(page, 'Total').fill('12');
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await expect(field(page, 'Date')).toHaveValue('2026-12-12');
  await expect(field(page, 'Merchant')).toHaveValue('My own name');
  await field(page, 'Total').fill('12,x');
  await saveButton(page).click();
  await expect(page.getByText('Enter an amount such as 12.34.')).toBeVisible();
  await field(page, 'Total').fill('12');
  await page.getByRole('button', { name: 'Transaction' }).click();
  const tag = (name: string) => page.getByRole('group', { name: 'Transaction' }).getByText(name, { exact: true });
  await tag('Return').click();
  await expect(page.getByRole('button', { name: 'Transaction' })).toContainText('Purchase + Return');
  await expect(page.locator('.total-box')).not.toContainText('-$');
  await page.getByText('I got money back overall').click();
  await expect(page.locator('.total-box')).toContainText('-$');
  // At least one tag stays on.
  await tag('Purchase').click();
  await tag('Return').click();
  await expect(page.getByRole('button', { name: 'Transaction' })).toContainText(/Purchase$/);
  await tag('Return').click();
  await tag('Purchase').click();
  await expect(page.getByRole('button', { name: 'Transaction' })).toContainText(/Return$/);
  await expect(page.locator('.total-box')).toContainText('-$');
  await save(page);
  await expect(page.locator('#results .row')).toContainText('-$12.00');
  expect((await server.receipts()).receipts[0]).toMatchObject({ merchant: 'My own name', totalMinor: -1200, kind: 'return' });
  await expect(page.locator('#results .row')).toContainText('Return');
  await page.goto('/receipts/?kind=purchase');
  await expect(page.getByText('No receipts match.')).toBeVisible();
  await page.goto('/receipts/?kind=return');
  await expect(page.locator('#results .row')).toHaveCount(1);
});

test('saving leads to a summary, and from there to the receipt or the next one', async ({ page, server }) => {
  await open(page);
  await choose(page, [join(IMAGES, 'unknown-deli.png')]);
  await expect(page.locator('.steps [aria-current]')).toContainText('Scan');
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await expect(page.locator('.steps [aria-current]')).toContainText('Review');
  await expect(page.locator('.banner')).toContainText('Check 1 field');
  await expect(page.locator('[data-field="merchant"]')).toHaveAttribute('data-doubt');
  await field(page, 'Merchant').fill('Corner Deli');
  await expect(page.locator('.banner')).toBeHidden();
  // The control over the row takes the tap, wherever the row is touched.
  for (const name of ['purchaseDate', 'categoryId']) {
    const row = page.locator(`[data-field="${name}"]`);
    expect(await row.evaluate((e) => {
      e.scrollIntoView({ block: 'center' });
      const { left, right, top, height } = e.getBoundingClientRect();
      return [left + 20, right - 10].every((x) => document.elementFromPoint(x, top + height / 2)?.matches('.cover'));
    }), name).toBe(true);
  }
  await field(page, 'Date').fill('2026-12-05');
  await expect(page.locator('[data-field="purchaseDate"] .shown')).toHaveText('Dec 5, 2026');
  await field(page, 'Total').focus();
  await page.getByRole('button', { name: 'Clear the total' }).click();
  await expect(field(page, 'Total')).toBeFocused();
  await field(page, 'Total').fill('8.25');
  await saveButton(page).click();
  await expect(page.locator('.saved-text')).toContainText('$8.25 at Corner Deli');
  await expect(page.locator('.saved-text')).toContainText('Dec 5, 2026');
  await expect.poll(async () => (await server.receipts()).count).toBe(1);
  await expect(page.locator('.saved-text')).not.toContainText('Uploading…');

  await page.reload();
  await expect(page.locator('.saved-text')).toContainText('$8.25 at Corner Deli');
  await expect.poll(() => page.locator('.page-tile img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(50);
  await page.locator('.saved-rows').getByText('Merchant').click();
  await field(page, 'Merchant').fill('Corner Cafe');
  await saveButton(page).click();
  await expect(page.locator('.saved-text')).toContainText('Corner Cafe');

  await choose(page, [depot], 'Scan another receipt');
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await choose(page, [lowes], 'Scan another');
  await expect(field(page, 'Merchant')).toHaveValue("Lowe's", { timeout: 60_000 });
  await saveButton(page).click();
  await page.getByRole('button', { name: 'View in Receipts' }).click();
  await expect(page.locator('#results')).toContainText('$27.24');
  // The one that was not saved is still there too.
  await expect(page.locator('#waiting .row')).toContainText('Home Depot');
  await expect(page.locator('#results .row')).toHaveCount(2);
});

test('the header, buttons and tabs stay in place', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await open(page);
  await choose(page, [depot]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await openDetails(page);
  const parts = page.locator('.bar, .save-bar, .dock');
  const places = () => parts.evaluateAll((all) => all.map((e) => { const { top, bottom } = e.getBoundingClientRect(); return [top, bottom]; }));
  const before = await places();
  expect(before).toHaveLength(3);
  expect(before[0]![0]).toBe(0);
  expect(before[1]![1]).toBe(before[2]![0]);
  expect(before[2]![1]).toBe(600);
  const scroller = page.locator('#page .page-scroll');
  await scroller.evaluate((e) => e.scrollTo(0, e.scrollHeight));
  expect(await scroller.evaluate((e) => e.scrollTop)).toBeGreaterThan(200);
  expect(await places()).toEqual(before);
  expect(await page.evaluate(() => { window.scrollTo(0, 500); return window.scrollY; })).toBe(0);
  await expect(field(page, 'Notes')).toBeInViewport();

  // A finger may only move the part that scrolls, and only while there is more to see. Otherwise iOS moves the whole page.
  const blocked = (selector: string, down: number) => page.evaluate(([target, by]) => {
    const element = document.querySelector(target as string)!;
    const touch = (type: string, y: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'touches', { value: [{ clientX: 100, clientY: y }] });
      return element.dispatchEvent(event);
    };
    touch('touchstart', 300);
    return !touch('touchmove', 300 + (by as number));
  }, [selector, down] as const);
  for (const part of ['.bar h1', '.save-bar', '.dock']) for (const down of [40, -40]) expect(await blocked(part, down), part).toBe(true);
  expect(await blocked('.hero', -40)).toBe(true);
  expect(await blocked('.hero', 40)).toBe(false);
  await scroller.evaluate((e) => e.scrollTo(0, 0));
  expect(await blocked('.hero', 40)).toBe(true);
  expect(await blocked('.hero', -40)).toBe(false);

  // Imitates the iPhone's keyboard, which covers the page without making it smaller.
  await field(page, 'Notes').focus();
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, value: 300 });
    visualViewport!.dispatchEvent(new Event('resize'));
  });
  await expect(page.locator('.save-bar')).toBeHidden();
  expect((await page.locator('.bar').boundingBox())!.y).toBe(0);
  const notes = (await field(page, 'Notes').boundingBox())!;
  expect(notes.y).toBeGreaterThan(50);
  expect(notes.y + notes.height).toBeLessThanOrEqual(300);
});

test('a remembered name is used for the next receipt', async ({ page, server }) => {
  await open(page);
  await choose(page, [join(IMAGES, 'unknown-deli.png')]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await expect(page.getByText('New merchant. Check the spelling.')).toBeVisible();
  await field(page, 'Merchant').fill('Corner Deli');
  await page.getByText('Next time, read').click();
  await save(page);
  await expect(page.locator('#results .row')).toHaveCount(1);
  await choose(page, [join(IMAGES, 'unknown-deli.png')]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await expect(field(page, 'Merchant')).toHaveValue('Corner Deli');
  await expect(page.getByText('This may already be saved')).toBeVisible();
  await menu(page, 'Discard receipt');
  await page.getByRole('dialog', { name: 'Discard this receipt?' }).getByRole('button', { name: 'Discard receipt' }).click();
  await expect(page.locator('#list')).toBeVisible();
  await expect(page.getByText('Not saved yet')).toBeHidden();
  expect((await server.receipts()).count).toBe(1);
});

test('receipts added offline are read, kept and uploaded later', async ({ page, context, server }) => {
  await open(page);
  // The first receipt downloads the text reader.
  await add(page, lowes);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#results .row')).toContainText("Lowe's");
  await expect(page.locator('#status')).toContainText('Offline');
  await choose(page, [depot]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await expect(field(page, 'Merchant')).toHaveValue('Home Depot');
  await save(page);
  await expect(page.locator('#waiting .row')).toContainText("Can't reach Receipts");
  await page.reload();
  await expect(page.locator('#waiting .row')).toContainText('Home Depot');
  expect((await server.receipts()).count).toBe(1);
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.locator('#results .row')).toHaveCount(2);
  await expect(page.locator('#waiting .row')).toHaveCount(0);
  expect((await server.receipts()).count).toBe(2);
});

test('an expired sign-in and failed uploads lose nothing', async ({ page, server }) => {
  await open(page);
  await choose(page, [depot]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await server.set({ signedIn: false });
  await save(page);
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
  await expect(page.locator('#waiting .row')).toContainText('Sign in to use Receipts.');
  await server.set({ signedIn: true, failUploads: 2 });
  await page.locator('#waiting .row').click();
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.locator('#waiting .row')).toContainText('Receipts had a problem');
  expect((await server.receipts()).count).toBe(0);
  await expect(async () => {
    if (await page.locator('#waiting .row').count()) {
      await page.locator('#waiting .row').click();
      await page.getByRole('button', { name: 'Try again', exact: true }).click();
    }
    await expect(page.locator('#results .row')).toHaveCount(1, { timeout: 3000 });
  }).toPass();
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeHidden();
  expect((await server.receipts()).count).toBe(1);
});

test('one scan of two receipts becomes two receipts', async ({ page, server }) => {
  await open(page);
  await choose(page, [join(FILES, 'two-receipts.jpg')]);
  await page.getByRole('button', { name: 'Split into 2' }).click();
  await expect(page.locator('.batch .row')).toHaveCount(2);
  await page.locator('.bar .back').click();
  await expect(page.locator('#waiting .row')).toHaveCount(2);
  await expect(page.locator('#waiting').getByText('Check and save')).toHaveCount(2, { timeout: 60_000 });
  for (const [name, total] of [['Home Depot', '87.52'], ["Lowe's", '27.24']]) {
    await page.locator('#waiting .row').first().click();
    await expect(field(page, 'Merchant')).toHaveValue(name!);
    await expect(field(page, 'Total')).toHaveValue(total!);
    await expect(page.getByText('This may already be saved')).toBeHidden();
    await save(page);
    await expect(page.locator('#results')).toContainText(name!);
    await expect(page.locator('#waiting')).not.toContainText(name!);
  }
  await expect(page.locator('#results .row')).toHaveCount(2);
  const details = await Promise.all((await server.receipts()).receipts.map((r) => server.receipt(r.id)));
  expect(details[0]!.sources).toEqual(details[1]!.sources);
  expect(details[0]!.files[0]!.crop).not.toEqual(details[1]!.files[0]!.crop);
});

test('a sideways photo can be turned and cropped', async ({ page, server }) => {
  await open(page);
  await choose(page, [join(FILES, 'sideways.jpg')]);
  await menu(page, 'Crop or turn picture');
  await page.getByRole('button', { name: 'Turn a quarter' }).click();
  const box = page.locator('.crop-box');
  await expect(box).toBeVisible();
  const frame = async () => (await box.boundingBox())!;
  // This receipt is a little wider than it is tall once it is upright.
  await expect.poll(async () => (await frame()).width > (await frame()).height).toBe(true);
  const before = await frame();
  await page.getByRole('button', { name: /^Bottom edge/ }).focus();
  await page.keyboard.press('ArrowUp');
  expect((await frame()).height).toBeLessThan(before.height);
  await page.mouse.move(before.x + 3, before.y + 3);
  await page.mouse.down();
  await page.mouse.move(before.x + 13, before.y + 13, { steps: 3 });
  await page.mouse.up();
  expect(Math.round((await frame()).x - before.x)).toBe(10);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await expect(field(page, 'Total')).toHaveValue('87.52');
  await save(page);
  await expect(page.locator('#results .row')).toHaveCount(1);
  const { id } = (await server.receipts()).receipts[0]!;
  const archive = (await server.receipt(id)).files.find((f) => f.kind === 'archive')!;
  expect(archive.crop!.rotation).toBe(90);
  expect(archive.width).toBeGreaterThan(archive.height!);
});

test('a tilted receipt on a speckled counter is found and read, logo included', async ({ page }) => {
  await open(page);
  await choose(page, [join(FILES, 'counter.jpg')]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await expect(field(page, 'Merchant')).toHaveValue(/^fernwood$/i);
  await expect(field(page, 'Total')).toHaveValue('11.62');
  await expect(field(page, 'Date')).toHaveValue('2026-12-26');
  await openDetails(page);
  await expect(field(page, 'Tax')).toHaveValue('0.34');
  await expect(field(page, 'Store number')).toHaveValue('512');
  await expect(field(page, 'Store location')).toHaveValue('1200 Test Pkwy Sample City');
});

test('a total and date in white on black are read', async ({ page }) => {
  await open(page);
  await choose(page, [join(FILES, 'boxed.jpg')]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await expect(field(page, 'Merchant')).toHaveValue(/^fernwood$/i);
  await expect(field(page, 'Total')).toHaveValue('15.98');
  await expect(field(page, 'Date')).toHaveValue('2026-12-27');
});

test('a location is recognized after its first receipt', async ({ page, server }) => {
  await open(page);
  await choose(page, [join(FILES, 'counter.jpg')]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await field(page, 'Merchant').fill('My Grocer');
  await save(page);
  await expect(page.locator('#results .row')).toHaveCount(1);
  await expect.poll(async () => (await server.receipts()).count).toBe(1);
  await page.waitForLoadState('networkidle');
  await choose(page, [join(FILES, 'counter.jpg')]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await expect(field(page, 'Merchant')).toHaveValue('My Grocer');
  await expect(page.getByText('You were at this address before.')).toBeVisible();
});

test('a long receipt is kept in overlapping parts and read once', async ({ page, server }) => {
  await open(page);
  await choose(page, [join(FILES, 'long.jpg')]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 80_000 });
  await expect(field(page, 'Total')).toHaveValue('330.79');
  await save(page);
  await expect(page.locator('#results .row')).toContainText('Publix');
  const { id } = (await server.receipts()).receipts[0]!;
  const saved = await server.receipt(id);
  const parts = saved.files.filter((f) => f.kind === 'archive');
  expect(parts.length).toBeGreaterThan(1);
  expect(parts.map((p) => p.part)).toEqual(parts.map((_, i) => i));
  expect(saved.ocrText.match(/SUBTOTAL/g)).toHaveLength(1);
});

test('several pictures can be one receipt', async ({ page, server }) => {
  await open(page);
  await choose(page, [depot]);
  await choose(page, [lowes], 'Add photo');
  await expect(page.locator('.page-tile')).toHaveCount(2);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await save(page);
  await expect(page.locator('#results .row')).toHaveCount(1);
  const { id } = (await server.receipts()).receipts[0]!;
  const saved = await server.receipt(id);
  expect(saved.files.filter((f) => f.kind === 'archive').map((f) => f.page)).toEqual([0, 1]);
  expect(saved.sources).toHaveLength(2);
});

test('several photos at once are one receipt each, and Done saves those without problems', async ({ page, server }) => {
  await open(page);
  await choose(page, [depot, join(FILES, 'make.py'), lowes, join(IMAGES, 'unknown-deli.png')]);
  await expect(page.getByText("isn't a picture or PDF")).toBeVisible();
  await page.getByRole('button', { name: 'OK' }).click();
  const rows = page.locator('.batch .row');
  await expect(rows).toHaveCount(3);
  await expect(page.getByText('1 of 3 receipts needs review. Done saves the other 2.')).toBeVisible({ timeout: 60_000 });
  await expect(rows.nth(0)).toContainText('Home Depot');
  await expect(rows.nth(0)).toContainText('$87.52');
  await expect(rows.nth(0).locator('.row-meta')).toHaveText('Scanned');
  await expect(rows.nth(1).locator('.row-meta')).toHaveText('Scanned');
  await expect(rows.nth(2).locator('.row-meta')).toHaveText('Needs Review · Merchant');
  await expect(rows.locator('img')).toHaveCount(3);
  // One can be looked at without leaving the others.
  await rows.nth(0).click();
  await expect(field(page, 'Merchant')).toHaveValue('Home Depot');
  await page.locator('.bar .back').click();
  await expect(rows).toHaveCount(3);
  // It can be left and found again.
  await page.reload();
  await expect(rows).toHaveCount(3);
  await page.locator('.bar .back').click();
  await page.getByRole('button', { name: 'Review all' }).click();

  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('#list')).toBeVisible();
  await expect(page.locator('#results .row')).toHaveCount(2);
  await expect(page.locator('#waiting .row')).toHaveCount(1);
  await expect(page.locator('#waiting')).toContainText('Check and save');
  expect((await server.receipts()).receipts.map((r) => r.merchant).sort()).toEqual(['Home Depot', "Lowe's"]);
});

test('receipts that need review follow one after the other', async ({ page, server }) => {
  await open(page);
  // The second photo of the same receipt is noticed, although neither is saved yet.
  await choose(page, [join(IMAGES, 'unknown-deli.png'), depot, depot]);
  const rows = page.locator('.batch .row');
  await expect(page.getByText('2 of 3 receipts need review. Done saves the other one.')).toBeVisible({ timeout: 60_000 });
  await expect(rows.nth(2).locator('.row-meta')).toHaveText('Needs Review · Possible duplicate');
  await rows.nth(0).click();
  await expect(page.getByText('1 more receipt to review after this one')).toBeVisible();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await expect(field(page, 'Merchant')).toHaveValue('Home Depot');
  await menu(page, 'Discard receipt');
  await page.getByRole('dialog').getByRole('button', { name: 'Discard receipt' }).click();
  // The skipped one comes around again.
  await expect(field(page, 'Merchant')).not.toHaveValue('Home Depot');
  await expect(page.getByRole('button', { name: 'Skip for now' })).toHaveCount(0);
  await field(page, 'Merchant').fill('Corner Deli');
  await saveButton(page).click();
  // The scanned one is still there for Done.
  await expect(page.getByText('1 receipt scanned. Done saves it.')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('#results .row')).toHaveCount(2);
  await expect(page.locator('#waiting .row')).toHaveCount(0);
  expect((await server.receipts()).receipts.map((r) => r.merchant).sort()).toEqual(['Corner Deli', 'Home Depot']);
});

test('PDFs and iPhone photos can be imported', async ({ page }) => {
  await open(page);
  await choose(page, [join(FILES, 'digital.pdf')]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await expect(field(page, 'Merchant')).toHaveValue('Best Buy');
  await expect(field(page, 'Total')).toHaveValue('40.65');
  await expect.poll(() => page.locator('.page-tile img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(100);
  await save(page);
  await expect(page.locator('#results .row')).toHaveCount(1);

  await choose(page, [join(FILES, 'photo.heic')]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await expect(field(page, 'Total')).toHaveValue('87.52');
  await save(page);
  await expect(page.locator('#results .row')).toHaveCount(2);

  await choose(page, [join(FILES, 'scanned.pdf')]);
  await page.getByRole('button', { name: '2 separate receipts' }).click();
  // The first is the same purchase as the photo above.
  await expect(page.locator('.batch .row-meta')).toHaveText([/Possible duplicate/, /Scanned|Needs Review/], { timeout: 60_000 });
  await page.locator('.bar .back').click();
  await expect(page.locator('#waiting').getByText('Check and save')).toHaveCount(2, { timeout: 60_000 });
  await expect(page.locator('#waiting')).toContainText('$87.52');
  await expect(page.locator('#waiting')).toContainText('$27.24');

  await choose(page, [join(FILES, 'make.py')]);
  await expect(page.getByText("isn't a picture or PDF")).toBeVisible();
  await page.getByRole('button', { name: 'OK' }).click();
});

test('receipts can be found, edited, merged, deleted and exported', async ({ page, server }) => {
  await open(page);
  await add(page, depot);
  await add(page, lowes, 2);
  const rows = page.locator('#results .row');
  await expect(rows).toHaveCount(2);

  const search = page.getByLabel('Search receipts');
  await search.fill('home 87.52');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Home Depot');
  await search.fill('nothing like this');
  await expect(page.getByText('No receipts match.')).toBeVisible();
  await search.fill('');
  await expect(rows).toHaveCount(2);

  await page.getByRole('button', { name: 'Filter and sort' }).click();
  await page.getByRole('dialog').getByLabel('Highest total', { exact: true }).fill('30');
  await page.getByRole('button', { name: 'Show receipts' }).click();
  await expect(rows).toHaveCount(1);
  await page.reload();
  await expect(rows).toHaveCount(1);
  await page.getByRole('button', { name: /Remove filter: At most/ }).click();
  await expect(rows).toHaveCount(2);

  // An edit made after someone else's change asks which one to keep.
  await rows.filter({ hasText: 'Home Depot' }).click();
  await page.getByRole('button', { name: 'Edit' }).click();
  const id = new URL(page.url()).searchParams.get('receipt')!;
  await page.evaluate(async (path) => {
    const { receipt } = await (await fetch(path)).json();
    await fetch(path, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Receipts': '1' }, body: JSON.stringify({ ...receipt, base: receipt.revision, notes: 'from the PC' }) });
  }, `/receipts/api/receipts/${id}`);
  await openDetails(page);
  await field(page, 'Notes').fill('from the phone');
  await saveButton(page).click();
  await page.getByRole('button', { name: 'Save my version' }).click();
  await expect(page.getByText('from the phone')).toBeVisible();
  expect(await server.receipt(id)).toMatchObject({ revision: 3, notes: 'from the phone' });
  await page.locator('.bar .back').click();

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Merchants' }).click();
  await page.getByRole('button', { name: "Edit Lowe's" }).click();
  await page.getByRole('dialog').getByLabel('Same store as').selectOption({ label: 'Home Depot' });
  await page.getByRole('button', { name: 'Merge' }).click();
  await expect(page.locator('#page')).toContainText('2 receipts');
  await page.locator('.bar .back').click();
  await page.locator('.bar .back').click();
  await expect(rows.filter({ hasText: 'Home Depot' })).toHaveCount(2);

  await rows.filter({ hasText: '$27.24' }).click();
  await page.getByRole('button', { name: 'Move to trash' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Move to trash' }).click();
  await expect(rows).toHaveCount(1);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Trash' }).click();
  await page.locator('#page[aria-label="Trash"] .rows .row').click();
  await page.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByRole('button', { name: 'Move to trash' })).toBeVisible();

  await page.goto('/receipts/?page=settings');
  await page.getByRole('button', { name: /Export everything/ }).click();
  const save = page.getByRole('button', { name: 'Save the file' });
  await expect(page.getByText('Ready: 2 receipts and 2 pictures')).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => Object.defineProperty(navigator, 'canShare', { value: undefined }));
  const download = page.waitForEvent('download');
  await save.click();
  const zip = readFileSync((await (await download).path())!);
  const archive = (await server.receipt(id)).files.find((f) => f.kind === 'archive')!;
  expect(zip.includes(await server.file(archive.id))).toBe(true);
  for (const name of ['manifest.json', 'receipts.csv', 'archive.jsonl', '2026-12-12 - Home Depot - USD 87.52']) expect(zip.includes(name), name).toBe(true);
});

test('fuel is found, split from the rest, and added up by month', async ({ page, server }) => {
  await open(page);
  await choose(page, [join(FILES, 'fuel.png')]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await expect(field(page, 'Merchant')).toHaveValue('RaceWay');
  await expect(field(page, 'Category').locator('option').first()).toHaveText('Gas (fuel)');
  await expect(page.getByText("$2.19 of this isn't fuel. It counts as Food & Dining.")).toBeVisible();
  await openDetails(page);
  await expect(field(page, 'Gallons')).toHaveValue('14.459');
  await expect(field(page, 'Price per gallon')).toHaveValue('2.699');
  await expect(field(page, 'Store location')).toHaveValue('100 Test Rd, Atlanta, GA 30303');
  await save(page);
  const rows = page.locator('#results .row');
  await expect(rows).toContainText('Gas + Food & Dining');
  await add(page, depot, 2);
  expect((await server.receipt((await server.receipts('q=raceway')).receipts[0]!.id))).toMatchObject({ fuelMinor: 3902, storeNumber: '0947', categoryId: null });

  // Another year shows nothing. This one shows both.
  await page.getByRole('button', { name: 'All dates' }).click();
  const sheet = page.getByRole('dialog');
  while ((await sheet.locator('strong').textContent()) !== '2026') await sheet.getByRole('button', { name: 'Previous year' }).click();
  await sheet.getByRole('button', { name: 'Dec' }).click();
  await expect(page.locator('#list-status')).toHaveText('2 receipts · $128.73');
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(page.getByText('No receipts match.')).toBeVisible();
  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(rows).toHaveCount(2);

  await page.getByRole('button', { name: 'Spending' }).click();
  await expect(page.locator('.total')).toHaveText('$128.73');
  await expect(page.locator('#page .chip')).toHaveText('December 2026');
  await expect(page.locator('#page .rows .row')).toHaveText([/Home.*\$87\.52/, /Gas.*\$39\.02/, /Food & Dining.*\$2\.19/]);
  await page.locator('#page .rows .row').filter({ hasText: 'Gas' }).click();
  await expect(page.locator('.total')).toHaveText('$39.02');
  await expect(page.locator('.facts')).toContainText('$2.699');
  await expect(page.locator('#page')).toContainText('RaceWay #0947');
  await expect(page.locator('#page')).toContainText('100 Test Rd, Atlanta, GA 30303');
  await expect(page.locator('#page a.row')).toHaveCount(1);
  await page.locator('.bar .back').click();
  await expect(page.locator('.total')).toHaveText('$128.73');
  await page.locator('#page .chip').click();
  await page.getByRole('button', { name: 'All of 2026' }).click();
  await expect(page.getByRole('heading', { name: 'By month' })).toBeVisible();
  await expect(page.locator('#page .rows').last()).toContainText('December 2026');
});

test('categories are chosen once per store, and can be changed', async ({ page, server }) => {
  await open(page);
  await choose(page, [join(IMAGES, 'unknown-deli.png')]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await field(page, 'Merchant').fill('Corner Deli');
  await field(page, 'Category').selectOption({ label: 'Food & Dining' });
  await expect(page.getByText('Food & Dining will be the usual category for Corner Deli.')).toBeVisible();
  await save(page);
  await expect(page.locator('#results .row')).toContainText('Food & Dining');

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Categories' }).click();
  await page.getByRole('button', { name: 'Add category' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Lunch');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Edit Food & Dining' }).click();
  await page.getByRole('dialog').getByLabel('When removed').selectOption({ label: 'Lunch' });
  await page.getByRole('button', { name: 'Remove category' }).click();
  await page.getByRole('dialog', { name: 'Remove Food & Dining?' }).getByRole('button', { name: 'Remove category' }).click();
  await expect(page.getByRole('button', { name: 'Edit Food & Dining' })).toBeHidden();
  await page.locator('.bar .back').click();
  await page.locator('.bar .back').click();
  await expect(page.locator('#results .row')).toContainText('Lunch');

  await page.getByRole('button', { name: 'Filter and sort' }).click();
  await page.getByRole('dialog').getByLabel('Category').selectOption({ label: 'Home' });
  await page.getByRole('button', { name: 'Show receipts' }).click();
  await expect(page.getByText('No receipts match.')).toBeVisible();
  await page.getByRole('button', { name: 'Remove filter: Home' }).click();
  await page.locator('#results .row').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(field(page, 'Category').locator('option').first()).toHaveText('Lunch (usual)');
  await field(page, 'Category').selectOption({ label: 'Health' });
  await saveButton(page).click();
  await expect(page.locator('.facts')).toContainText('Health');
  expect((await server.receipts()).receipts[0]!.category).toBe('Health');
});

test('a draft read by an older version is filled in again', async ({ page }) => {
  await open(page);
  await choose(page, [join(FILES, 'fuel.png')]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await openDetails(page);
  await field(page, 'Notes').fill('road trip');
  await page.waitForTimeout(600);
  await page.evaluate(() => new Promise<void>((resolve) => {
    indexedDB.open('receipts-app').onsuccess = (event) => {
      const drafts = (event.target as IDBOpenDBRequest).result.transaction('drafts', 'readwrite').objectStore('drafts');
      drafts.getAll().onsuccess = (all) => {
        const [draft] = (all.target as IDBRequest).result;
        const { fuelMinor: _f, gallonsMilli: _g, gallonPriceMilli: _p, categoryId: _c, address: _a, ...fields } = draft.fields;
        draft.fields = { ...fields, merchant: 'x RaceWay 0947' };
        draft.recognition.parser = '0.1.0';
        drafts.put(draft).onsuccess = () => resolve();
      };
    };
  }));
  await page.reload();
  await expect(field(page, 'Merchant')).toHaveValue('RaceWay');
  await expect(field(page, 'Notes')).toHaveValue('road trip');
  await expect(page.getByText("$2.19 of this isn't fuel.")).toBeVisible();
});

for (const [name, crop, receipts] of [
  ['could not find in its picture', { x: 0, y: 0, width: 1500, height: 2000 }, []],
  ['took for several receipts', { x: 0, y: 0, width: 1200, height: 1900 }, [{ x: 0, y: 0, width: 300, height: 500 }, { x: 300, y: 0, width: 900, height: 1900 }]],
] as const) test(`a receipt that an older version ${name} is read again`, async ({ page }) => {
  await open(page);
  await choose(page, [join(FILES, 'counter.jpg')]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await openDetails(page);
  await field(page, 'Notes').fill('snacks');
  await page.waitForTimeout(600);
  await page.evaluate((old) => new Promise<void>((resolve) => {
    indexedDB.open('receipts-app').onsuccess = (event) => {
      const drafts = (event.target as IDBOpenDBRequest).result.transaction('drafts', 'readwrite').objectStore('drafts');
      drafts.getAll().onsuccess = (all) => {
        const [draft] = (all.target as IDBRequest).result;
        Object.assign(draft.pages[0], old);
        draft.pages[0].text.lines = draft.pages[0].text.lines.slice(0, 2);
        Object.assign(draft.fields, { merchant: 'COB TR SME', purchaseDate: null, totalMinor: null });
        delete draft.recognition.reader;
        drafts.put(draft).onsuccess = () => resolve();
      };
    };
  }), { crop, receipts });
  await page.reload();
  await expect(field(page, 'Date')).toHaveValue('2026-12-26', { timeout: 60_000 });
  await expect(field(page, 'Merchant')).toHaveValue(/^fernwood$/i);
  await expect(field(page, 'Total')).toHaveValue('11.62');
  await expect(field(page, 'Notes')).toHaveValue('snacks');
  await expect(page.getByText('This looks like')).toHaveCount(0);
});

test('a page that was open during an update can still read', async ({ page, server }) => {
  await open(page);
  await server.set({ updated: true });
  await choose(page, [depot]);
  await expect(field(page, 'Merchant')).toHaveValue('Home Depot', { timeout: 60_000 });
  await choose(page, [join(FILES, 'scanned.pdf')], 'Scan another');
  await expect(page.getByText('Close and reopen the app')).toBeVisible();
});

test('a draft that could not be read is read again the next time', async ({ page }) => {
  await open(page);
  const reader = '**/receipts/ocr/tesseract/**';
  await page.context().route(reader, (route) => route.fulfill({ status: 404 }));
  await choose(page, [depot]);
  const failure = page.getByText('You can still fill in the details yourself.');
  await expect(failure).toBeVisible({ timeout: 60_000 });
  await openDetails(page);
  await field(page, 'Notes').fill('paint');
  await page.waitForTimeout(600);
  await page.context().unroute(reader);
  await page.reload();
  await expect(field(page, 'Merchant')).toHaveValue('Home Depot', { timeout: 60_000 });
  await expect(field(page, 'Notes')).toHaveValue('paint');
  await expect(failure).toHaveCount(0);
});

test('every screen fits a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await open(page);
  await add(page, depot);
  const fits = async (name: string) => {
    expect(await page.locator('.page-scroll:visible, .bar:visible, .save-bar:visible, .page-header:visible').evaluateAll((all) => all.length > 0 && all.every((e) => e.scrollWidth <= e.clientWidth)), name).toBe(true);
  };
  await fits('list');
  // The floating button never covers the end of the list.
  await page.locator('#list-scroll').evaluate((e) => e.scrollTo(0, e.scrollHeight));
  const [button, lastRow] = await Promise.all([picker(page, 'Add receipt').boundingBox(), page.locator('#results .row').last().boundingBox()]);
  expect(lastRow!.y + lastRow!.height).toBeLessThanOrEqual(button!.y);
  await choose(page, [join(IMAGES, 'unknown-deli.png')]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Transaction' }).click();
  await openDetails(page);
  await fits('review');
  await saveButton(page).click();
  await expect(page.getByRole('heading', { name: 'Receipt saved', level: 1 })).toBeVisible();
  await fits('saved');
  await page.locator('.bar .back').click();
  const tabs = await page.locator('.phone-nav a').evaluateAll((links) => links.map((a) => {
    const range = document.createRange();
    range.selectNode(a.lastChild!);
    return range.getBoundingClientRect().width <= a.getBoundingClientRect().width && a.getBoundingClientRect().width >= 44;
  }));
  expect(tabs).toEqual([true, true, true, true, true, true]);
  await page.locator('#results .row').first().click();
  await expect(page.locator('.total')).toBeVisible();
  await fits('receipt');
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(field(page, 'Merchant')).toBeVisible();
  await openDetails(page);
  await fits('edit');
  for (const name of ['merchants', 'categories', 'settings', 'trash', 'spending&period=2026-12', 'spending&period=2026', 'spending&period=2026-12&category=00000000-0000-4000-8000-000000000004']) {
    // Leaving while something loads counts as an error in WebKit.
    await page.waitForLoadState('networkidle');
    await page.goto(`/receipts/?page=${name}`);
    await expect(page.locator('#page h1')).toBeVisible();
    await fits(name);
  }
});

test('items are read, named once, and found again', async ({ page, server }) => {
  const items = page.locator('.items').first();
  const row = (name: string) => items.locator('.item').filter({ hasText: name });
  await open(page);
  // A pen line crosses the items.
  await choose(page, [join(FILES, 'marked.jpg')]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await expect(items.locator('summary')).toContainText('2 · $15.98');
  // Folded away, and without names until they are asked for.
  await expect(items.locator('.item').first()).toBeHidden();
  await items.locator('summary').click();
  await expect(row('718 STORAGE BOX')).toHaveCount(2);
  await expect(items).not.toContainText('Suggested name');
  await items.getByRole('button', { name: 'Find names' }).click();
  await expect(row('Storage Box With Lid')).toHaveCount(2);
  await expect(row('Storage Box With Lid').first()).toContainText('Suggested name');

  await row('Storage Box With Lid').first().click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toContainText('Printed as “718 STORAGE BOX”');
  await sheet.getByLabel('Name').fill('Big Blue Tote');
  await expect(items.getByRole('button', { name: 'Find names' })).toBeHidden();
  await sheet.getByRole('button', { name: 'Done' }).click();
  // Both lines are the same product.
  await expect(row('Big Blue Tote')).toHaveCount(2);
  await expect(items).not.toContainText('Suggested name');
  await row('Big Blue Tote').last().click();
  await sheet.getByLabel('Price').fill('9');
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(items).toContainText('These add up to $16.99, but the total before tax is $15.98.');
  await row('$9.00').click();
  await sheet.getByLabel('Price').fill('7.99');
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(items.locator('.items-note')).toBeHidden();
  await save(page);
  await expect(page.locator('#results .row')).toHaveCount(1);

  // The next receipt from there uses the corrected name at once.
  await expect.poll(async () => (await server.receipts()).count).toBe(1);
  await choose(page, [join(FILES, 'boxed.jpg')]);
  await expect(saveButton(page)).toBeEnabled({ timeout: 60_000 });
  await items.locator('summary').click();
  await expect(row('Big Blue Tote')).toHaveCount(2);
  await expect(items).not.toContainText('Suggested name');
  await save(page);
  await expect(page.locator('#results .row')).toHaveCount(2);
  const { receipts } = await server.receipts('q=tote');
  expect(receipts).toHaveLength(2);
  expect((await server.receipt(receipts[0]!.id)).items[0]).toMatchObject({ text: '718 STORAGE BOX', code: '', name: 'Big Blue Tote', suggested: false, minor: 799 });

  await page.locator('#results .row').first().click();
  await row('Big Blue Tote').first().click();
  await expect(sheet).toContainText('Bought 4 times');
  await sheet.locator('.item:enabled').first().click();
  await expect(page).toHaveURL(new RegExp(receipts[1]!.id));
});

test('items can be added, removed and corrected on a saved receipt', async ({ page, server }) => {
  await open(page);
  await add(page, depot);
  await page.locator('#results .row').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByRole('heading', { name: 'Edit receipt' })).toBeVisible();
  const items = page.locator('.items').first();
  await expect(items.locator('.item')).toHaveCount(3);
  await items.locator('summary').click();
  await items.locator('.item').last().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove item' }).click();
  await items.getByRole('button', { name: 'Add item' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Add item' }).click();
  await expect(sheet).toContainText('Enter a name.');
  await sheet.getByLabel('Name').fill('Coupon');
  await sheet.getByLabel('Price').fill('2.50');
  await sheet.getByLabel('Discount or return').check();
  await sheet.getByRole('button', { name: 'Add item' }).click();
  await expect(items.locator('.item').last()).toContainText('-$2.50');
  await saveButton(page).click();
  await expect(page.locator('.total')).toHaveText('$87.52');
  const { receipts } = await server.receipts();
  const saved = (await server.receipt(receipts[0]!.id)).items;
  expect(saved.map((item) => item.minor)).toEqual([1297, 2998, -250]);
});
