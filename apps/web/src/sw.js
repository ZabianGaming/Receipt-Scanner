// Opens Receipts without a connection. Receipt data and pictures are never stored here.
const SHELL = 'receipts-shell-__VERSION__';
const KEPT = 'receipts-files-v1';
const LOOK = 'receipts-atlas-v1';
const FILES = ['/receipts/', '/receipts/symbols.svg', '__FILES__'];
// Atlas's own look. Shown from the saved copy, and refreshed for next time.
const ATLAS = ['/notes.css', '/icons.svg', '/Inter-Variable.woff2', '/atlas.png'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL);
    await shell.addAll(FILES.map((path) => new Request(path, { cache: 'reload' })));
    const look = await caches.open(LOOK);
    await look.addAll(ATLAS);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('receipts-') && ![SHELL, KEPT, LOOK].includes(name)) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

async function refreshed(event, path) {
  const cache = await caches.open(LOOK);
  const saved = await cache.match(path);
  const update = fetch(path).then(async (response) => {
    if (response.ok) await cache.put(path, response.clone());
    return response;
  });
  if (!saved) return update;
  event.waitUntil(update.catch(() => {}));
  return saved;
}

async function kept(request) {
  const cache = await caches.open(KEPT);
  const saved = await cache.match(request);
  if (saved) return saved;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const path = request.mode === 'navigate' && url.pathname === '/receipts/index.html' ? '/receipts/' : url.pathname;
  if (path.startsWith('/receipts/api/') || path === '/receipts/sign-in') return;
  if (ATLAS.includes(path)) event.respondWith(refreshed(event, path));
  else if (FILES.includes(path)) event.respondWith(caches.open(SHELL).then(async (cache) => (await cache.match(path)) ?? fetch(request)));
  // Their addresses change with every version, so a saved copy is always right.
  else if (/^\/receipts\/(?:assets|ocr)\//.test(path)) event.respondWith(kept(request));
});
