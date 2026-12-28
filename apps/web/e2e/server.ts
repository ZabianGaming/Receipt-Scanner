/**
 * Runs Receipts on this computer with the real Worker code and temporary storage, for tests and for
 * trying changes. It plays the part of Atlas and Cloudflare Access around it.
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeEnv, fakeFetch, signIn } from '@receipts/api/testing';
import worker from '@receipts/api';

const PORT = Number(process.env.PORT ?? 5180);
const TYPES: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.gz': 'application/gzip', '.webmanifest': 'application/manifest+json',
};
const dist = new URL('../dist/', import.meta.url);
const atlas = new URL('../atlas/', import.meta.url);

function file(folder: URL, path: string): Response {
  const target = new URL('.' + (path.endsWith('/') ? path + 'index.html' : path), folder);
  if (!target.href.startsWith(folder.href)) return new Response('Not found', { status: 404 });
  try {
    return new Response(readFileSync(fileURLToPath(target)), { headers: { 'Content-Type': TYPES[extname(target.pathname)] ?? 'application/octet-stream' } });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

/** Names that the language model would suggest. */
const NAMES: Record<string, string> = { '718 STORAGE BOX': 'Storage Box With Lid', 'HAMMER 16OZ': '16 oz Hammer' };
const newEnv = () => ({
  ...fakeEnv(async (request) => file(dist, new URL(request.url).pathname)),
  AI: {
    async run(_model: string, input: Record<string, unknown>) {
      const lines = (input.messages as { content: string }[])[1]!.content.split('\n').slice(1);
      return { response: { names: lines.map((line, i) => ({ line: i + 1, name: NAMES[line.replace(/^\d+\. /, '')] ?? '' })) } };
    },
  },
});
globalThis.fetch = fakeFetch as typeof fetch;
const token = await signIn();
let env = newEnv();
let signedIn = true;
/** Makes the next uploads fail, as a bad connection would. */
let failUploads = 0;
/** Removes the files of the version that is open, as an update does. */
let updated = false;

async function respond(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  if (pathname === '/__test') {
    const settings = (await request.json()) as { reset?: boolean; signedIn?: boolean; failUploads?: number; updated?: boolean };
    if (settings.reset) env = newEnv();
    signedIn = settings.signedIn ?? true;
    failUploads = settings.failUploads ?? 0;
    updated = settings.updated ?? false;
    return new Response(null, { status: 204 });
  }
  if (updated && pathname.startsWith('/receipts/assets/')) return new Response('Not found', { status: 404 });
  if (pathname === '/receipts' || pathname.startsWith('/receipts/')) {
    const isPrivate = pathname.startsWith('/receipts/api/') || pathname === '/receipts/sign-in';
    if (isPrivate && !signedIn) return new Response(null, { status: 302, headers: { Location: 'https://sign-in.example/' } });
    if (pathname.includes('/files/') && request.method === 'PUT' && failUploads > 0) {
      failUploads -= 1;
      return new Response('Bad gateway', { status: 502 });
    }
    const headers = new Headers(request.headers);
    if (isPrivate) headers.set('Cf-Access-Jwt-Assertion', token);
    return worker.fetch(new Request(request, { headers }), env);
  }
  if (pathname === '/' || pathname === '/notes') return new Response('<!doctype html><title>Atlas</title>', { headers: { 'Content-Type': 'text/html' } });
  return file(atlas, pathname);
}

createServer(async (message, reply) => {
  const chunks: Uint8Array[] = [];
  for await (const chunk of message) chunks.push(chunk as Uint8Array);
  const method = message.method ?? 'GET';
  const request = new Request(`http://${message.headers.host}${message.url}`, {
    method,
    headers: Object.entries(message.headers).map(([name, value]) => [name, String(value)] as [string, string]),
    ...(method === 'GET' || method === 'HEAD' ? {} : { body: Buffer.concat(chunks) }),
  });
  const response = await respond(request);
  reply.writeHead(response.status, Object.fromEntries(response.headers));
  reply.end(Buffer.from(await response.arrayBuffer()));
}).listen(PORT, () => console.log(`Receipts test server: http://localhost:${PORT}/receipts/`));
