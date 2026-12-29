import { createHash, randomUUID } from 'node:crypto';
import { CATEGORY, DEFAULT_CATEGORIES } from '@receipts/merchant-profiles';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { MerchantSummary, NewReceipt, Purchase, ReceiptDetail, ReceiptFields, ReceiptItem, ReceiptPage, Spending } from '../src/types.ts';
import worker from '../src/worker.ts';
import { fakeEnv, fakeFetch, signIn } from './fakes.ts';

const ORIGIN = 'https://atlas.example';
const owner = await signIn();
let env: ReturnType<typeof fakeEnv>;

beforeEach(() => {
  env = fakeEnv();
  vi.stubGlobal('fetch', fakeFetch);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface CallOptions {
  token?: string | null;
  body?: unknown;
  bytes?: string;
  headers?: Record<string, string>;
}

function call(method: string, path: string, { token = owner, body, bytes, headers = {} }: CallOptions = {}): Promise<Response> {
  const content = bytes ?? (body === undefined ? undefined : JSON.stringify(body));
  return worker.fetch(
    new Request(ORIGIN + path, {
      method,
      headers: {
        ...(token ? { 'Cf-Access-Jwt-Assertion': token } : {}),
        ...(method === 'GET' ? {} : { Origin: ORIGIN, 'X-Receipts': '1' }),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(content === undefined ? {} : { 'Content-Length': String(Buffer.byteLength(content)) }),
        ...headers,
      },
      ...(content === undefined ? {} : { body: content }),
    }),
    env,
  );
}

const api = (method: string, path: string, options?: CallOptions) => call(method, `/receipts/api/${path}`, options);
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

const FIELDS: ReceiptFields = {
  merchant: 'Home Depot',
  purchaseDate: '2026-12-24',
  purchaseTime: '14:05',
  currency: 'USD',
  totalMinor: 8412,
  subtotalMinor: 7900,
  taxMinor: 512,
  storeNumber: '0117',
  address: '1 Main St, Atlanta, GA 30303',
  categoryId: null,
  fuelMinor: null,
  gallonsMilli: null,
  gallonPriceMilli: null,
  notes: '',
  kind: 'purchase',
};

/** A receipt whose one picture holds `content`. */
function sample(fields: Partial<NewReceipt> = {}, content = 'picture ' + randomUUID()) {
  const source = { id: randomUUID(), sha256: sha('source ' + content), name: 'IMG_1.jpg', mime: 'image/jpeg', bytes: 2_000_000 };
  const file = {
    id: randomUUID(), kind: 'archive' as const, page: 0, part: 0, sha256: sha(content), mime: 'image/jpeg', bytes: content.length,
    width: 1100, height: 2400, sourceId: source.id, sourcePage: 0, crop: { x: 1, y: 2, width: 3, height: 4, rotation: 90 },
  };
  const receipt: NewReceipt = {
    ...FIELDS, merchantText: 'THE HOME DEPOT #0117', ocrText: 'CORDLESS DRILL 79.00\nTOTAL 84.12', recognition: { parser: '0.1.0' }, items: [],
    sources: [source], files: [file], ...fields,
  };
  return { id: randomUUID(), content, file, source, receipt };
}

async function save(fields?: Partial<NewReceipt>, content?: string): Promise<ReceiptDetail> {
  const { id, receipt, file, content: bytes } = sample(fields, content);
  expect((await api('PUT', `receipts/${id}`, { body: { base: null, ...receipt } })).status).toBe(200);
  expect((await api('PUT', `receipts/${id}/files/${file.id}`, { bytes })).status).toBe(204);
  const response = await api('POST', `receipts/${id}/complete`);
  expect(response.status).toBe(200);
  return ((await response.json()) as { receipt: ReceiptDetail }).receipt;
}

const list = async (query = '') => (await (await api('GET', `receipts?${query}`)).json()) as ReceiptPage;
const ids = async (query: string) => (await list(query)).receipts.map((r) => r.id);

describe('access', () => {
  const id = randomUUID();
  const routes: [string, string][] = [
    ['GET', '/receipts/api/receipts'], ['GET', `/receipts/api/receipts/${id}`], ['PUT', `/receipts/api/receipts/${id}`],
    ['PUT', `/receipts/api/receipts/${id}/files/${id}`], ['POST', `/receipts/api/receipts/${id}/complete`],
    ['DELETE', `/receipts/api/receipts/${id}`], ['POST', `/receipts/api/receipts/${id}/restore`], ['GET', `/receipts/api/files/${id}`],
    ['GET', '/receipts/api/duplicates'], ['GET', '/receipts/api/merchants'], ['PUT', `/receipts/api/merchants/${id}`],
    ['POST', `/receipts/api/merchants/${id}/merge`], ['DELETE', `/receipts/api/merchants/${id}/aliases`], ['GET', '/receipts/api/export'],
    ['GET', '/receipts/api/categories'], ['PUT', `/receipts/api/categories/${id}`], ['DELETE', `/receipts/api/categories/${id}`], ['GET', '/receipts/api/spending'],
    ['GET', `/receipts/api/receipts/${id}/purchases`], ['POST', '/receipts/api/names'],
    ['GET', '/receipts/api/anything-else'],
  ];
  const refused: [string, number, () => Promise<string | null>][] = [
    ['no token', 401, async () => null],
    ['a forged token', 401, () => signIn({ forged: true })],
    ['another application', 401, () => signIn({ audience: 'b'.repeat(64) })],
    ['another team', 401, () => signIn({ issuer: 'https://other.cloudflareaccess.com' })],
    ['an expired token', 401, () => signIn({ expires: '-1m' })],
    ['another person', 403, () => signIn({ claims: { email: 'someone@example.com' } })],
    ['the desktop service token', 403, () => signIn({ claims: { sub: '', common_name: '1'.repeat(32) + '.access' } })],
  ];

  test.each(refused)('%s is refused with %i on every private route', async (_name, status, token) => {
    const value = await token();
    for (const [method, path] of routes) expect((await call(method, path, { token: value })).status, `${method} ${path}`).toBe(status);
  });

  test.each(['OWNER_EMAIL', 'ACCESS_ISSUER', 'ACCESS_AUD'] as const)('a missing %s closes every private route', async (name) => {
    delete (env as Partial<typeof env>)[name];
    for (const [method, path] of routes) expect((await call(method, path)).status, `${method} ${path}`).toBe(503);
  });

  test('sign-in returns to the page, with the reason when it was refused', async () => {
    expect((await call('GET', '/receipts/sign-in')).headers.get('Location')).toBe('/receipts/');
    const other = await signIn({ claims: { email: 'someone@example.com' } });
    expect((await call('GET', '/receipts/sign-in', { token: other })).headers.get('Location')).toBe('/receipts/?refused=403');
    expect((await call('GET', '/receipts/sign-in', { token: null })).status).toBe(401);
  });

  test('changes need our own page', async () => {
    const saved = await save();
    const path = `receipts/${saved.id}`;
    const attempts = [{ Origin: 'https://evil.example' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'X-Receipts': '' }];
    for (const headers of attempts) expect((await api('DELETE', path, { headers: headers as unknown as Record<string, string> })).status).toBe(403);
    expect((await list()).count).toBe(1);
  });

  test('pages are public, carry their own rules and never hold API data', async () => {
    env.ASSETS.fetch = async (request) => new Response(new URL(request.url).pathname);
    const page = await call('GET', '/receipts/', { token: null });
    expect(await page.text()).toBe('/receipts/');
    expect(page.headers.get('Content-Security-Policy')).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(page.headers.get('Cache-Control')).toBe('no-cache');
    expect((await call('GET', '/receipts/assets/app-1.js', { token: null })).headers.get('Cache-Control')).toContain('immutable');
    expect((await call('GET', '/receipts?x=1', { token: null })).headers.get('Location')).toBe('/receipts/?x=1');
    expect((await api('GET', 'receipts')).headers.get('Cache-Control')).toBe('private, no-store');
  });
});

describe('saving', () => {
  test('a receipt appears only after its files arrive, and downloads byte for byte', async () => {
    const { id, receipt, file, content } = sample();
    const started = await api('PUT', `receipts/${id}`, { body: { base: null, ...receipt } });
    expect(await started.json()).toEqual({ saved: false, missing: [file.id] });
    expect((await list()).count).toBe(0);
    expect((await api('GET', `receipts/${id}`)).status).toBe(404);
    expect((await api('POST', `receipts/${id}/complete`)).status).toBe(409);
    expect((await api('GET', `files/${file.id}`)).status).toBe(404);

    expect((await api('PUT', `receipts/${id}/files/${file.id}`, { bytes: content })).status).toBe(204);
    const { receipt: saved } = (await (await api('POST', `receipts/${id}/complete`)).json()) as { receipt: ReceiptDetail };
    expect(saved).toMatchObject({ ...FIELDS, id, revision: 1, merchantText: 'THE HOME DEPOT #0117', recognition: { parser: '0.1.0' }, files: [{ ...file }] });
    const download = await api('GET', `files/${file.id}`);
    expect(await download.text()).toBe(content);
    expect(download.headers.get('Content-Type')).toBe('image/jpeg');
  });

  test('damaged, short and unknown files are refused', async () => {
    const { id, receipt, file, content } = sample();
    await api('PUT', `receipts/${id}`, { body: { base: null, ...receipt } });
    const path = `receipts/${id}/files/`;
    expect((await api('PUT', path + file.id, { bytes: 'x'.repeat(content.length) })).status).toBe(422);
    expect((await api('PUT', path + file.id, { bytes: content.slice(1) })).status).toBe(422);
    expect((await api('PUT', path + randomUUID(), { bytes: content })).status).toBe(404);
    expect((await api('PUT', `receipts/${randomUUID()}/files/${file.id}`, { bytes: content })).status).toBe(404);
    expect(env.IMAGES.objects.size).toBe(0);
  });

  test('every step can be repeated without a second receipt', async () => {
    const { id, receipt, file, content } = sample();
    const start = () => api('PUT', `receipts/${id}`, { body: { base: null, ...receipt } });
    await start();
    await api('PUT', `receipts/${id}/files/${file.id}`, { bytes: content });
    expect(await (await start()).json()).toEqual({ saved: false, missing: [] });
    expect((await api('PUT', `receipts/${id}/files/${file.id}`, { bytes: content })).status).toBe(204);
    await api('POST', `receipts/${id}/complete`);
    expect((await api('POST', `receipts/${id}/complete`)).status).toBe(200);
    expect(await (await start()).json()).toEqual({ saved: true, missing: [] });
    expect((await list()).count).toBe(1);
  });

  test('a draft changed before it finished uploading replaces the earlier attempt', async () => {
    const first = sample();
    await api('PUT', `receipts/${first.id}`, { body: { base: null, ...first.receipt } });
    await api('PUT', `receipts/${first.id}/files/${first.file.id}`, { bytes: first.content });
    const second = sample({ totalMinor: 100 });
    const started = await api('PUT', `receipts/${first.id}`, { body: { base: null, ...second.receipt } });
    expect(await started.json()).toEqual({ saved: false, missing: [second.file.id] });
    expect(env.IMAGES.objects.size).toBe(0);
    await api('PUT', `receipts/${first.id}/files/${second.file.id}`, { bytes: second.content });
    await api('POST', `receipts/${first.id}/complete`);
    expect((await list()).receipts).toMatchObject([{ id: first.id, totalMinor: 100 }]);
  });

  test('unknown values stay unknown', async () => {
    const saved = await save({ merchant: '', purchaseDate: null, purchaseTime: null, totalMinor: null, subtotalMinor: null, taxMinor: null });
    expect(saved).toMatchObject({ merchant: '', merchantId: null, purchaseDate: null, totalMinor: null });
  });

  test.each([
    [{ purchaseDate: '2026-02-30' }], [{ purchaseTime: '25:00' }], [{ totalMinor: 1.5 }], [{ currency: 'usd' }], [{ merchant: 'a\nb' }],
    [{ items: [{ text: 'A' }] }], [{ items: [{ text: '', code: '', name: '', suggested: false, quantityMilli: 1000, unit: '', minor: 1 }] }],
    [{ files: [] }], [{ sources: [] }], [{ ocrText: 7 }], [{ notes: 'x'.repeat(10_001) }], [{ base: 'x' }], [{ kind: 'gift' }],
  ])('invalid input %j is refused', async (change) => {
    const { id, receipt } = sample();
    expect((await api('PUT', `receipts/${id}`, { body: { base: null, ...receipt, ...change } })).status).toBe(422);
    expect((await api('PUT', 'receipts/not-an-id', { body: { base: null, ...receipt } })).status).toBe(404);
  });
});

describe('editing', () => {
  test('an edit is saved with its history', async () => {
    const saved = await save();
    const body = { base: 1, ...FIELDS, merchant: "Lowe's", totalMinor: -500, notes: 'Returned\nthe drill', kind: 'return' };
    const { receipt } = (await (await api('PUT', `receipts/${saved.id}`, { body })).json()) as { receipt: ReceiptDetail };
    expect(receipt).toMatchObject({ revision: 2, merchant: "Lowe's", totalMinor: -500, notes: 'Returned\nthe drill' });
    const rows = env.DB.sqlite.prepare('SELECT action, changes FROM receipt_history ORDER BY id').all();
    expect(rows.map((r) => r.action)).toEqual(['created', 'edited']);
    expect(JSON.parse(String(rows[1]!.changes))).toEqual({ merchant: ['Home Depot', "Lowe's"], totalMinor: [8412, -500], notes: ['', 'Returned\nthe drill'], kind: ['purchase', 'return'] });
  });

  test('a receipt can be a purchase, a return or both, and is found by either', async () => {
    const { kind: _kind, ...older } = FIELDS;
    const add = async (fields: object) => {
      const { id, receipt } = sample();
      const { kind: _own, ...rest } = receipt;
      const response = await api('PUT', `receipts/${id}`, { body: { base: null, ...rest, ...fields } });
      expect(response.status).toBeLessThan(300);
      env.DB.sqlite.prepare("UPDATE receipts SET status = 'saved' WHERE id = ?").run(id);
      return id;
    };
    // Versions from before the tags only send a total.
    const bought = await add({});
    const returned = await add({ totalMinor: -500 });
    const both = await add({ totalMinor: 324, kind: 'both' });
    expect((await ids('kind=purchase')).sort()).toEqual([bought, both].sort());
    expect((await ids('kind=return')).sort()).toEqual([returned, both].sort());
    expect(await ids('kind=both')).toEqual([both]);
    expect((await api('GET', 'receipts?kind=x')).status).toBe(422);
    const { receipt } = (await (await api('PUT', `receipts/${bought}`, { body: { base: 1, ...older, kind: 'both' } })).json()) as { receipt: ReceiptDetail };
    expect(receipt.kind).toBe('both');
  });

  test('an edit from an old revision changes nothing and returns the current receipt', async () => {
    const saved = await save();
    await api('PUT', `receipts/${saved.id}`, { body: { base: 1, ...FIELDS, notes: 'phone' } });
    const late = await api('PUT', `receipts/${saved.id}`, { body: { base: 1, ...FIELDS, notes: 'pc' } });
    expect(late.status).toBe(409);
    expect(((await late.json()) as { receipt: ReceiptDetail }).receipt).toMatchObject({ revision: 2, notes: 'phone' });
  });

  test('trash can be undone, and removes files only when emptied', async () => {
    const saved = await save();
    const path = `receipts/${saved.id}`;
    expect((await api('DELETE', `${path}?forever=1`)).status).toBe(404);
    expect((await api('DELETE', path)).status).toBe(204);
    expect((await list()).count).toBe(0);
    expect((await list('trash=1')).receipts).toMatchObject([{ id: saved.id }]);
    expect((await api('POST', `${path}/restore`)).status).toBe(204);
    expect((await list()).count).toBe(1);
    await api('DELETE', path);
    expect(env.IMAGES.objects.size).toBe(1);
    expect((await api('DELETE', `${path}?forever=1`)).status).toBe(204);
    expect(env.IMAGES.objects.size).toBe(0);
    expect((await list('trash=1')).count).toBe(0);
    expect(await ids('q=drill')).toEqual([]);
    expect(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM sources').get()!.n).toBe(0);
  });
});

describe('finding', () => {
  test('every searched word has to match the text, notes, merchant or total', async () => {
    const drill = await save();
    const milk = await save({ merchant: 'Publix', merchantText: 'PUBLIX', ocrText: 'WHOLE MILK 4.19\nTOTAL 4.19', totalMinor: 419, notes: 'party' });
    expect(await ids('q=home+depot')).toEqual([drill.id]);
    expect(await ids('q=homedepot')).toEqual([drill.id]);
    expect(await ids('q=dep+dril')).toEqual([drill.id]);
    expect(await ids('q=party+milk')).toEqual([milk.id]);
    expect(await ids('q=84.12')).toEqual([drill.id]);
    expect(await ids('q=$4.19')).toEqual([milk.id]);
    expect(await ids('q=milk+drill')).toEqual([]);
    expect(await ids('q=' + encodeURIComponent('"milk" OR * ( -'))).toEqual([]);
    expect((await ids('q=' + encodeURIComponent('- "milk"')))).toEqual([milk.id]);
    expect((await list('q=%25')).count).toBe(2);
  });

  test('edited notes are searchable at once', async () => {
    const saved = await save();
    await api('PUT', `receipts/${saved.id}`, { body: { base: 1, ...FIELDS, notes: 'warranty' } });
    expect(await ids('q=warranty')).toEqual([saved.id]);
  });

  test('filters combine, and each order puts unknown values last', async () => {
    const a = await save({ purchaseDate: '2026-01-10', totalMinor: 5000 });
    const b = await save({ purchaseDate: '2026-03-10', totalMinor: 100 });
    const c = await save({ purchaseDate: null, purchaseTime: null, totalMinor: null, merchant: '' });
    const d = await save({ purchaseDate: '2026-02-10', totalMinor: 900, merchant: 'Aldi' });
    expect(await ids('sort=newest')).toEqual([b.id, d.id, a.id, c.id]);
    expect(await ids('sort=oldest')).toEqual([a.id, d.id, b.id, c.id]);
    expect(await ids('sort=highest')).toEqual([a.id, d.id, b.id, c.id]);
    expect(await ids('sort=lowest')).toEqual([b.id, d.id, a.id, c.id]);
    expect((await ids('sort=merchant'))[0]).toBe(d.id);
    expect((await ids('sort=merchant')).at(-1)).toBe(c.id);
    expect(await ids(`merchant=${a.merchantId}&from=2026-01-01&to=2026-02-28&min=1000`)).toEqual([a.id]);
    for (const query of ['sort=random', 'from=2026-13-01', 'min=1.5', 'cursor=abc']) expect((await api('GET', `receipts?${query}`)).status, query).toBe(422);
  });

  test.each(['newest', 'oldest', 'added', 'highest', 'lowest', 'merchant'])('pages sorted by %s show each receipt once', async (sort) => {
    for (let i = 0; i < 85; i++) await save({ purchaseDate: i % 7 ? `2026-05-${10 + (i % 5)}` : null, totalMinor: i % 4 ? i % 6 : null, merchant: i % 5 ? 'Café ' + (i % 3) : '' });
    const seen: string[] = [];
    let page = await list(`sort=${sort}`);
    expect(page.count).toBe(85);
    while (true) {
      seen.push(...page.receipts.map((r) => r.id));
      if (!page.next) break;
      page = await list(`sort=${sort}&cursor=${page.next}`);
      expect(page.count).toBeNull();
    }
    expect(seen).toHaveLength(85);
    expect(new Set(seen).size).toBe(85);
  });

  test('duplicates by file ignore receipts split from the same scan', async () => {
    const saved = await save({}, 'one scan');
    const source = saved.sources[0]!;
    const find = async (query: string) => (await (await api('GET', `duplicates?${query}`)).json()) as { sameFile: unknown[]; similar: unknown[] };
    expect(await find(`sha256=${source.sha256}&source=${randomUUID()}`)).toMatchObject({ sameFile: [{ id: saved.id }], similar: [] });
    expect(await find(`sha256=${source.sha256}&source=${source.id}`)).toEqual({ sameFile: [], similar: [] });
    expect(await find('date=2026-12-24&total=8412')).toMatchObject({ sameFile: [], similar: [{ id: saved.id }] });
  });
});

describe('merchants', () => {
  const merchants = async () => ((await (await api('GET', 'merchants')).json()) as { merchants: { id: string; name: string; aliases: string[]; count: number; lastDate: string }[] }).merchants;

  test('locations are remembered with their store, and follow every correction', async () => {
    const places = async () => Object.fromEntries((await merchants()).map((m) => [m.name, (m as unknown as MerchantSummary).places]));
    const ocrText = 'x |\n100 Test Rd\nAtlanta, GA 30303\n404-555-0123\nMILK 2.00\nTOTAL 2.00';
    const keys = ['at:100 TEST 30303', 'tel:4045550123'];
    const first = await save({ merchant: 'Targe', ocrText });
    expect(await places()).toEqual({ Targe: keys });
    await api('PUT', `receipts/${first.id}`, { body: { base: 1, ...FIELDS, merchant: 'Target' } });
    expect(await places()).toEqual({ Targe: [], Target: keys });
    // Another store in the same building has its own phone number.
    const other = await save({ merchant: 'Corner Deli', ocrText: ocrText.replace('0123', '0199') });
    expect(await places()).toMatchObject({ Target: ['tel:4045550123'], 'Corner Deli': ['tel:4045550199'] });
    await api('DELETE', `receipts/${other.id}`);
    expect(await places()).toMatchObject({ Target: keys, 'Corner Deli': [] });
  });

  test('spellings and remembered names group under one merchant', async () => {
    await save();
    await save({ merchant: 'THE HOME DEPOT #0117', alias: 'HD SUPPLY' });
    await save({ merchant: 'HD Supply', purchaseDate: '2026-12-25' });
    expect(await merchants()).toMatchObject([{ name: 'Home Depot', aliases: ['HD SUPPLY'], count: 3, lastDate: '2026-12-25' }]);
  });

  test('a rename keeps the old name working, and cannot take a name in use', async () => {
    const depot = await save();
    await save({ merchant: 'Publix' });
    const path = `merchants/${depot.merchantId}`;
    expect((await api('PUT', path, { body: { name: 'publix' } })).status).toBe(409);
    expect((await api('PUT', path, { body: { name: ' ' } })).status).toBe(422);
    expect((await api('PUT', path, { body: { name: 'The Depot' } })).status).toBe(204);
    const again = await save({ merchant: 'Home Depot' });
    expect(again).toMatchObject({ merchantId: depot.merchantId, merchant: 'The Depot' });
    expect((await api('PUT', path, { body: { name: 'Home Depot' } })).status).toBe(204);
    expect((await merchants())[0]).toMatchObject({ name: 'Home Depot', aliases: ['The Depot'] });
    expect((await api('DELETE', `${path}/aliases?alias=The+Depot`)).status).toBe(204);
    expect((await merchants())[0]).toMatchObject({ aliases: [] });
  });

  test('a merge moves every receipt and refuses edits based on the old state', async () => {
    const a = await save({ merchant: 'HomeDepo', alias: 'HMDPT' });
    const b = await save();
    expect((await api('POST', `merchants/${a.merchantId}/merge`, { body: { into: a.merchantId } })).status).toBe(404);
    expect((await api('POST', `merchants/${a.merchantId}/merge`, { body: { into: b.merchantId } })).status).toBe(204);
    expect(await merchants()).toMatchObject([{ id: b.merchantId, count: 2, aliases: ['HMDPT', 'HomeDepo'] }]);
    expect((await api('PUT', `receipts/${a.id}`, { body: { base: 1, ...FIELDS } })).status).toBe(409);
  });
});

describe('categories', () => {
  const FUEL = { fuelMinor: 3902, gallonsMilli: 14459, gallonPriceMilli: 2699 };
  const store = async (name: string) => ((await (await api('GET', 'merchants')).json()) as { merchants: MerchantSummary[] }).merchants.find((m) => m.name === name)!;
  const spending = async (from = '2026-01-01', to = '2026-12-31') => (await (await api('GET', `spending?from=${from}&to=${to}`)).json()) as Spending;
  const edit = async (receipt: ReceiptDetail, change: Partial<ReceiptFields>) =>
    ((await (await api('PUT', `receipts/${receipt.id}`, { body: { ...receipt, base: receipt.revision, ...change } })).json()) as { receipt: ReceiptDetail }).receipt;
  const sums = async () => {
    const found: Record<string, number> = {};
    for (const { categoryId, minor } of (await spending()).rows) found[categoryId ?? 'none'] = (found[categoryId ?? 'none'] ?? 0) + minor;
    return found;
  };

  test('the first ones are the ones the app knows', async () => {
    expect(await (await api('GET', 'categories')).json()).toEqual({ categories: DEFAULT_CATEGORIES });
  });

  test('a store has a usual category, and one receipt can differ', async () => {
    expect(await save()).toMatchObject({ category: 'Home', categoryId: null });
    const other = await save({ categoryId: CATEGORY.auto });
    expect(other).toMatchObject({ category: 'Auto', categoryId: CATEGORY.auto });
    expect((await store('Home Depot')).categoryId).toBe(CATEGORY.home);
    expect(await edit(other, { categoryId: CATEGORY.home })).toMatchObject({ category: 'Home', categoryId: null });
  });

  test('the first choice for a new store is remembered', async () => {
    expect(await save({ merchant: 'Corner Deli' })).toMatchObject({ category: '' });
    expect(await save({ merchant: 'Corner Deli', categoryId: CATEGORY.gas })).toMatchObject({ category: 'Gas', categoryId: CATEGORY.gas });
    expect((await store('Corner Deli')).categoryId).toBeNull();
    expect(await save({ merchant: 'Corner Deli', categoryId: CATEGORY.dining })).toMatchObject({ category: 'Food & Dining', categoryId: null });
    expect(await save({ merchant: 'Corner Deli' })).toMatchObject({ category: 'Food & Dining' });
  });

  test('fuel counts as gas, and the rest as what the store usually sells', async () => {
    expect(await save({ merchant: 'RaceWay', totalMinor: 3902, ...FUEL })).toMatchObject({ category: 'Gas', ...FUEL });
    expect((await save({ merchant: 'RaceWay', totalMinor: 4500, ...FUEL })).category).toBe('Gas + Food & Dining');
    await save({ merchant: 'RaceWay', totalMinor: 250 });
    await save({ merchant: 'RaceWay', totalMinor: 4000, ...FUEL, categoryId: CATEGORY.other });
    await save({ merchant: 'RaceWay', totalMinor: -1000, ...FUEL });
    expect(await sums()).toEqual({ [CATEGORY.gas]: 3902 * 2 - 1000, [CATEGORY.dining]: 598 + 250, [CATEGORY.other]: 4000 });
    const { rows, count } = await spending();
    expect(count).toBe(5);
    expect(rows.find((r) => r.categoryId === CATEGORY.gas)).toMatchObject({ month: '2026-12', merchant: 'RaceWay', storeNumber: '0117', count: 3, gallonsMilli: 28918, fuelMinor: 7804 });

    expect(await list(`category=${CATEGORY.gas}&min=0`)).toMatchObject({ count: 2, totals: [{ currency: 'USD', minor: 7804 }] });
    expect(await list(`category=${CATEGORY.dining}`)).toMatchObject({ count: 2, totals: [{ currency: 'USD', minor: 848 }] });
    expect(await ids('category=none')).toEqual([]);
    expect((await api('GET', 'receipts?category=x')).status).toBe(422);
  });

  test('what cannot be counted is reported', async () => {
    await save({ purchaseDate: '2026-11-30' });
    await save({ totalMinor: null });
    await save({ purchaseDate: null });
    await save({ currency: 'CAD' });
    await api('DELETE', `receipts/${(await save()).id}`);
    expect(await spending('2026-12-01', '2026-12-31')).toMatchObject({ count: 1, noTotal: 1, noDate: 1, rows: [{ currency: 'CAD', minor: 8412 }] });
    expect(await list()).toMatchObject({ count: 4, totals: [{ currency: 'USD', minor: 16824 }, { currency: 'CAD', minor: 8412 }] });
    expect((await api('GET', 'spending?from=2026-12-01')).status).toBe(422);
  });

  test('they can be added, renamed and removed', async () => {
    const id = randomUUID();
    const put = async (which: string, name: string) => (await api('PUT', `categories/${which}`, { body: { name } })).status;
    expect(await put(id, 'Pets')).toBe(204);
    expect(await put(id, 'gas')).toBe(409);
    expect(await put(CATEGORY.gas, 'Fuel')).toBe(204);
    const receipt = await save({ categoryId: id });
    expect(receipt.category).toBe('Pets');
    expect((await api('PUT', `merchants/${receipt.merchantId}`, { body: { name: 'Home Depot', categoryId: id } })).status).toBe(204);
    expect((await api('DELETE', `categories/${CATEGORY.gas}`)).status).toBe(422);
    expect((await api('DELETE', `categories/${id}?into=${id}`)).status).toBe(404);
    expect((await api('DELETE', `categories/${id}?into=${CATEGORY.other}`)).status).toBe(204);
    expect((await store('Home Depot')).categoryId).toBe(CATEGORY.other);
    expect((await list()).receipts[0]).toMatchObject({ category: 'Other', revision: 2 });
    expect((await api('DELETE', `categories/${CATEGORY.other}`)).status).toBe(204);
    expect((await list()).receipts[0]).toMatchObject({ category: '' });
    // A receipt that waited on the phone meanwhile still uploads.
    expect(await save({ categoryId: id })).toMatchObject({ categoryId: null });
    expect(await save({ merchant: 'USPS' })).toMatchObject({ category: '' });
  });

  test('receipts scanned before categories existed still upload', async () => {
    const { id, receipt } = sample();
    const { address: _a, categoryId: _c, fuelMinor: _f, gallonsMilli: _g, gallonPriceMilli: _p, ...old } = receipt;
    expect((await api('PUT', `receipts/${id}`, { body: { base: null, ...old } })).status).toBe(200);
  });
});

test('export returns every saved receipt once, including the trash', async () => {
  const saved = [];
  for (let i = 0; i < 25; i++) saved.push((await save()).id);
  await api('DELETE', `receipts/${saved[0]}`);
  const { id, receipt } = sample();
  await api('PUT', `receipts/${id}`, { body: { base: null, ...receipt } });
  const seen: ReceiptDetail[] = [];
  let after: number | null = 0;
  while (after !== null) {
    const page = (await (await api('GET', `export?after=${after}`)).json()) as { receipts: ReceiptDetail[]; next: number | null };
    seen.push(...page.receipts);
    after = page.next;
  }
  expect(seen.map((r) => r.id)).toEqual(saved);
  expect(seen[0]!.deletedAt).not.toBeNull();
  expect(seen[1]).toMatchObject({ ocrText: expect.stringContaining('DRILL'), files: [{ kind: 'archive' }], sources: [{ name: 'IMG_1.jpg' }] });
});

describe('items', () => {
  const item = (text: string, more: Partial<ReceiptItem> = {}): ReceiptItem => ({ text, code: '', name: '', suggested: false, quantityMilli: 1000, unit: '', minor: 100, ...more });
  const asked: string[] = [];
  /** Answers like the real models do. */
  const answer = (names: Record<string, string>) => ({
    async run(_model: string, input: Record<string, unknown>) {
      const [, { content }] = input.messages as [unknown, { content: string }];
      asked.push(content);
      return { response: { names: content.split('\n').slice(1).map((row, i) => ({ line: i + 1, name: names[row.replace(/^\d+\. /, '')] ?? '' })) } };
    },
  });
  const nameThem = async (merchant: string, items: ReceiptItem[], suggest = true) => (await (await api('POST', 'names', { body: { merchant, items, suggest } })).json()) as { names: ({ name: string; suggested: boolean } | null)[]; complete: boolean };
  beforeEach(() => void (asked.length = 0));

  test('are saved, edited, exported and searched with their receipt', async () => {
    const items = [item('KS ORG EGGS', { code: '745002', name: 'Organic Eggs', suggested: true, minor: 949 }), item('BANANAS', { quantityMilli: 1250, unit: 'lb', minor: null })];
    const saved = await save({ items });
    expect(saved.items).toEqual(items);
    expect(await ids('q=organic+egg')).toEqual([saved.id]);
    expect(await ids('q=rganic')).toEqual([]);
    const update = async (body: object) => ((await (await api('PUT', `receipts/${saved.id}`, { body })).json()) as { receipt: ReceiptDetail }).receipt;
    expect((await update({ base: 1, ...FIELDS, notes: 'x' })).items).toEqual(items);
    const next = [item('SODA')];
    expect((await update({ base: 2, ...FIELDS, items: next })).items).toEqual(next);
    expect((await api('PUT', `receipts/${saved.id}`, { body: { base: 2, ...FIELDS, items: [] } })).status).toBe(409);
    const page = (await (await api('GET', 'export')).json()) as { receipts: ReceiptDetail[] };
    expect(page.receipts[0]!.items).toEqual(next);
    await api('DELETE', `receipts/${saved.id}`);
    await api('DELETE', `receipts/${saved.id}?forever=1`);
    expect(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM receipt_items').get()!.n).toBe(0);
  });

  test('a confirmed name is used from then on, by code or shorthand, without asking again', async () => {
    env.AI = answer({ 'ORG EGGS': 'Organic Eggs', SODA: 'Soda' });
    await save({ merchant: 'Costco', items: [item('KS ORG EGGS', { code: '745002', name: 'My Eggs' })] });
    expect(await nameThem('Costco', [item('KS 0RG EGG5', { code: '745002' }), item('ks org eggs'), item('ORG EGGS'), item('ZX')])).toEqual({
      names: [{ name: 'My Eggs', suggested: false }, { name: 'My Eggs', suggested: false }, { name: 'Organic Eggs', suggested: true }, null], complete: true,
    });
    expect(asked).toEqual(['Store: Costco\n1. ORG EGGS\n2. ZX']);
    // A suggestion is remembered too, but never replaces a confirmed name.
    env.AI = answer({ ZX: 'Zed' });
    await nameThem('Costco', [item('ORG EGGS'), item('KS ORG EGGS', { code: '745002' })]);
    expect(asked).toHaveLength(1);
    await save({ merchant: 'Costco', items: [item('KS ORG EGGS', { code: '745002', name: 'Other', suggested: true })] });
    expect((await nameThem('Costco', [item('KS ORG EGGS')])).names).toEqual([{ name: 'My Eggs', suggested: false }]);
    // Another store may mean something else.
    expect((await nameThem('Aldi', [item('KS ORG EGGS')])).names).toEqual([null]);
  });

  test('suggestions are only made when asked for', async () => {
    env.AI = answer({ SODA: 'Soda' });
    await save({ merchant: 'Aldi', items: [item('EGGS', { name: 'Eggs' })] });
    expect(await nameThem('Aldi', [item('EGGS'), item('SODA')], false)).toEqual({ names: [{ name: 'Eggs', suggested: false }, null], complete: true });
    expect(asked).toEqual([]);
    await nameThem('Aldi', [item('SODA')]);
    expect((await nameThem('Aldi', [item('SODA')], false)).names).toEqual([null]);
  });

  test('names move along when stores are merged', async () => {
    const a = await save({ merchant: 'Cosco', items: [item('EGGS', { name: 'Brown Eggs' })] });
    const b = await save({ merchant: 'Costco' });
    await api('POST', `merchants/${a.merchantId}/merge`, { body: { into: b.merchantId } });
    expect((await nameThem('Costco', [item('EGGS')])).names).toEqual([{ name: 'Brown Eggs', suggested: false }]);
  });

  test('only words are sent, and made-up names are dropped', async () => {
    env.AI = answer({ 'MILK GAL': 'Milk 2 Gallon', 'BREAD WHT': 'White Bread', 'FZ PISTACHIO': 'Iceberg Lettuce' });
    expect((await nameThem('Aldi', [item('MILK GAL 4111111111111111', { code: '12345' }), item('BREAD WHT ****1234'), item('FZ PISTACHIO')])).names).toEqual([null, { name: 'White Bread', suggested: true }, null]);
    expect(asked).toEqual(['Store: Aldi\n1. MILK GAL\n2. BREAD WHT\n3. FZ PISTACHIO']);
  });

  test('the next model is used when one was retired, and without any the shorthand stays', async () => {
    const models: string[] = [];
    const working = answer({ EGGS: 'Eggs' });
    env.AI = { run: async (model, input) => (models.push(model) === 1 ? Promise.reject(new Error('deprecated')) : { choices: [{ message: { content: JSON.stringify(((await working.run(model, input)) as { response: unknown }).response) } }] }) };
    expect(await nameThem('Aldi', [item('EGGS')])).toEqual({ names: [{ name: 'Eggs', suggested: true }], complete: true });
    expect(new Set(models).size).toBe(2);
    env.AI = { run: () => Promise.reject(new Error('daily limit')) };
    expect(await nameThem('Aldi', [item('EGGS')])).toEqual({ names: [null], complete: false });
    delete env.AI;
    expect(await nameThem('Aldi', [item('EGGS')])).toEqual({ names: [null], complete: false });
  });

  test('a long receipt is split into several questions', async () => {
    const texts = Array.from({ length: 40 }, (_, i) => `THING ${String.fromCharCode(65 + (i % 26))}${i}`);
    env.AI = answer(Object.fromEntries(texts.map((text) => [text, `Thing ${text.slice(6)}`])));
    const { names } = await nameThem('Aldi', texts.map((text) => item(text)));
    expect(asked).toHaveLength(3);
    expect(names.map((name) => name?.name)).toEqual(texts.map((text) => `Thing ${text.slice(6)}`));
  });

  test('earlier purchases of an item are listed, newest first', async () => {
    const eggs = (minor: number, more = {}) => ({ items: [item('SODA'), item('EGGS', { minor, ...more })] });
    const old = await save({ merchant: 'Aldi', purchaseDate: '2026-01-05', ...eggs(300) });
    const recent = await save({ merchant: 'Aldi', purchaseDate: '2026-02-05', ...eggs(350, { name: 'Eggs' }) });
    const other = await save({ merchant: 'Publix', purchaseDate: '2026-03-05', items: [item('LG EGG', { name: 'eggs', minor: 400 })] });
    await save({ merchant: 'Target', purchaseDate: '2026-04-05', ...eggs(999) });
    const purchases = async (id: string, position: number) => ((await (await api('GET', `receipts/${id}/purchases?item=${position}`)).json()) as { purchases: Purchase[] }).purchases;
    expect((await purchases(old.id, 1)).map((p) => p.receiptId)).toEqual([recent.id, old.id]);
    expect((await purchases(recent.id, 1)).map((p) => [p.merchant, p.minor])).toEqual([['Publix', 400], ['Aldi', 350], ['Aldi', 300]]);
    expect((await purchases(other.id, 0)).map((p) => p.receiptId)).toEqual([other.id, recent.id]);
    expect((await api('GET', `receipts/${old.id}/purchases?item=x`)).status).toBe(422);
  });
});
