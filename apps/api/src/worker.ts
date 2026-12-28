import { refusal } from './access.ts';
import { GAS, listCategories, removeCategory, saveCategory, setUsualCategory } from './categories.ts';
import { listProducts, listPurchases, nameItems } from './items.ts';
import { listMerchants, mergeMerchant, removeAlias, renameMerchant, type MerchantChange } from './merchants.ts';
import { completeReceipt, exportPage, getReceipt, purgeReceipt, setDeleted, startReceipt, updateReceipt } from './receipts.ts';
import { findDuplicates, listReceipts } from './search.ts';
import { readSpending } from './spending.ts';
import type { Env } from './types.ts';
import { InvalidInput, isId, readAlias, readDate, readFields, readItems, readMerchant, readName, readNewReceipt, readShorthand, record } from './validate.ts';

const API = '/receipts/api/';
const MAX_JSON_BYTES = 1024 * 1024;

// Atlas's rules, plus WebAssembly for the text reader.
const PAGE_RULES = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "connect-src 'self'",
  "img-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

declare const FixedLengthStream: undefined | (new (length: number) => { readable: ReadableStream; writable: WritableStream });

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
}
const missing = () => json({ error: 'Not found.' }, 404);
const done = () => new Response(null, { status: 204 });
const doneOrMissing = (ok: boolean) => (ok ? done() : missing());
const redirect = (location: string, status: 302 | 303) => new Response(null, { status, headers: { Location: location, 'Cache-Control': 'no-store' } });

async function readJson(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) throw new InvalidInput('JSON required.');
  if (Number(request.headers.get('Content-Length') ?? 0) > MAX_JSON_BYTES) throw new InvalidInput('The request is too large.');
  const text = await request.text();
  if (text.length > MAX_JSON_BYTES) throw new InvalidInput('The request is too large.');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new InvalidInput('Invalid JSON.');
  }
  return record(value, 'Request');
}

/** Only our own pages may change anything. */
function sameSite(request: Request, url: URL): boolean {
  const { headers } = request;
  return headers.get('Origin') === url.origin && headers.get('Sec-Fetch-Site') !== 'cross-site' && headers.get('X-Receipts') === '1';
}

interface FileRow {
  key: string;
  sha256: string;
  mime: string;
  bytes: number;
  uploaded: number;
}
const FILE_ROW = 'SELECT object_key AS key, sha256, mime, bytes, uploaded FROM receipt_files WHERE id = ?';

async function upload(request: Request, env: Env, receiptId: string, fileId: string): Promise<Response> {
  const file = await env.DB.prepare(`${FILE_ROW} AND receipt_id = ?`).bind(fileId, receiptId).first<FileRow>();
  if (!file) return missing();
  if (file.uploaded) return done();
  if (!request.body || Number(request.headers.get('Content-Length')) !== file.bytes) return json({ error: 'The file size does not match.' }, 422);
  let body: ReadableStream = request.body;
  if (typeof FixedLengthStream !== 'undefined') {
    // R2 needs to know the length in advance. This also stops a longer body.
    const fixed = new FixedLengthStream(file.bytes);
    body.pipeTo(fixed.writable).catch(() => {});
    body = fixed.readable;
  }
  try {
    // R2 refuses the file if its contents don't match the hash.
    await env.IMAGES.put(file.key, body, { sha256: file.sha256, httpMetadata: { contentType: file.mime } });
  } catch (error) {
    console.error('Upload refused', error instanceof Error ? error.message : error);
    return json({ error: 'The file arrived damaged. Try again.' }, 422);
  }
  if ((await env.IMAGES.head(file.key))?.size !== file.bytes) return json({ error: 'The file arrived incomplete. Try again.' }, 422);
  await env.DB.prepare('UPDATE receipt_files SET uploaded = 1 WHERE id = ?').bind(fileId).run();
  return done();
}

async function download(env: Env, fileId: string): Promise<Response> {
  const file = await env.DB.prepare(`${FILE_ROW} AND uploaded = 1`).bind(fileId).first<FileRow>();
  if (!file) return missing();
  const object = await env.IMAGES.get(file.key);
  if (!object?.body) return missing();
  return new Response(object.body, {
    headers: {
      'Content-Type': file.mime,
      'Content-Length': String(object.size),
      ETag: `"${file.sha256}"`,
      'Cache-Control': 'private, max-age=86400, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function merchantResult(change: MerchantChange): Response {
  if (change === 'taken') return json({ error: 'Another merchant already uses that name. Merge them instead.' }, 409);
  return doneOrMissing(change === 'done');
}

async function api(request: Request, env: Env, url: URL): Promise<Response> {
  const { method } = request;
  if (method !== 'GET' && !sameSite(request, url)) return json({ error: 'Cross-site writes are refused.' }, 403);
  const [resource, id = '', child, childId = ''] = url.pathname.slice(API.length).split('/');
  if ((id && !isId(id)) || (childId && !isId(childId))) return missing();
  const route = `${method} ${resource}${id && '/:id'}${child ? '/' + child : ''}${childId && '/:id'}`;
  const query = url.searchParams;
  const now = new Date().toISOString();
  const db = env.DB;
  switch (route) {
    case 'GET receipts':
      return json(await listReceipts(db, query));
    case 'GET receipts/:id': {
      const receipt = await getReceipt(db, id);
      return receipt ? json({ receipt }) : missing();
    }
    case 'PUT receipts/:id': {
      const input = await readJson(request);
      if (input.base === null) return json(await startReceipt(env, id, readNewReceipt(input), now));
      if (!Number.isSafeInteger(input.base)) throw new InvalidInput('The edit has no starting revision.');
      const result = await updateReceipt(db, id, input.base as number, readFields(input), input.items === undefined ? undefined : readItems(input.items), readAlias(input), now);
      if (!result) return missing();
      return 'conflict' in result ? json({ error: 'This receipt was changed somewhere else.', receipt: result.conflict }, 409) : json(result);
    }
    case 'PUT receipts/:id/files/:id':
      return upload(request, env, id, childId);
    case 'POST receipts/:id/complete': {
      const result = await completeReceipt(db, id, now);
      if (!result) return missing();
      return 'missing' in result ? json({ error: 'Some files have not arrived yet.', missing: result.missing }, 409) : json(result);
    }
    case 'DELETE receipts/:id':
      return doneOrMissing(query.get('forever') === '1' ? await purgeReceipt(db, env.IMAGES, id) : await setDeleted(db, id, true, now));
    case 'POST receipts/:id/restore':
      return doneOrMissing(await setDeleted(db, id, false, now));
    case 'GET receipts/:id/purchases': {
      const position = Number(query.get('item') ?? NaN);
      if (!Number.isSafeInteger(position) || position < 0) throw new InvalidInput('Unknown item.');
      return json({ purchases: await listPurchases(db, id, position) });
    }
    case 'POST names': {
      const input = await readJson(request);
      return json(await nameItems(env, readMerchant(input.merchant), readShorthand(input.items), input.suggest === true, now));
    }
    case 'GET products':
      return json({ products: await listProducts(db) });
    case 'GET files/:id':
      return download(env, id);
    case 'GET duplicates':
      return json(await findDuplicates(db, query));
    case 'GET merchants':
      return json({ merchants: await listMerchants(db) });
    case 'PUT merchants/:id': {
      const { name, categoryId } = await readJson(request);
      if (categoryId !== undefined && categoryId !== null && !isId(categoryId)) throw new InvalidInput('Unknown category.');
      const change = await renameMerchant(db, id, readName(name));
      if (change === 'done' && categoryId !== undefined) await setUsualCategory(db, id, categoryId);
      return merchantResult(change);
    }
    case 'POST merchants/:id/merge': {
      const { into } = await readJson(request);
      return isId(into) ? merchantResult(await mergeMerchant(db, id, into, now)) : missing();
    }
    case 'DELETE merchants/:id/aliases':
      await removeAlias(db, id, query.get('alias') ?? '');
      return done();
    case 'GET categories':
      return json({ categories: await listCategories(db) });
    case 'PUT categories/:id':
      if ((await saveCategory(db, id, readName((await readJson(request)).name))) === 'taken') return json({ error: 'Another category already has that name.' }, 409);
      return done();
    case 'DELETE categories/:id':
      if (id === GAS) throw new InvalidInput('Fuel is counted here, so this category can only be renamed.');
      return doneOrMissing(await removeCategory(db, id, query.get('into'), now));
    case 'GET spending':
      return json(await readSpending(db, readDate(query.get('from')), readDate(query.get('to'))));
    case 'GET export': {
      const after = Number(query.get('after') ?? 0);
      if (!Number.isSafeInteger(after) || after < 0) throw new InvalidInput('Invalid page.');
      return json(await exportPage(db, after));
    }
    default:
      return missing();
  }
}

async function page(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
  const asset = await env.ASSETS.fetch(request);
  const headers = new Headers(asset.headers);
  headers.set('Content-Security-Policy', PAGE_RULES);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  // Built files have their hash or version in the address.
  const versioned = asset.ok && /^\/receipts\/(?:assets|ocr)\//.test(url.pathname);
  headers.set('Cache-Control', versioned ? 'public, max-age=31536000, immutable' : 'no-cache');
  return new Response(asset.body, { status: asset.status, headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/receipts') return redirect('/receipts/' + url.search, 302);
    const signingIn = request.method === 'GET' && url.pathname === '/receipts/sign-in';
    if (!signingIn && !url.pathname.startsWith(API)) return page(request, env, url);
    const refused = await refusal(request, env);
    // The Home Screen app has no back button, so a refused sign-in returns to the page with the reason.
    if (signingIn && refused?.status !== 401) return redirect(refused ? `/receipts/?refused=${refused.status}` : '/receipts/', 303);
    if (refused) return json({ error: refused.error }, refused.status);
    try {
      return await api(request, env, url);
    } catch (error) {
      if (error instanceof InvalidInput) return json({ error: error.message }, 422);
      console.error('Receipts request failed', error instanceof Error ? error.message : error);
      return json({ error: 'Receipts had a problem. Try again.' }, 500);
    }
  },
};
