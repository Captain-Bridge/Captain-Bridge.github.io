// Built as /sw.js. Only the bundled reader is cached, never live pages, media or downloads.
const prefix = 'uesc-reader-';
const revision = '__REVISION__';
const name = prefix + '__VERSION__-' + revision;
const files = new Set(__FILES__);
const index = '/offline/index.json';

async function download(path) {
  const response = await fetch(path, { cache: 'no-store', redirect: 'error' });
  if (!response.ok) throw Error('Offline data unavailable');
  return response;
}

async function dataset() {
  // A shell-only update can reuse the data already verified by the active worker.
  for (const key of await caches.keys()) {
    if (key !== name && key.startsWith(prefix) && key.endsWith('-' + revision)) {
      const previous = await caches.match(index, { cacheName: key });
      if (previous) return previous;
    }
  }
  const version = await (await download('/offline/version.json?v=' + revision)).json();
  if (version.schema !== 1 || version.revision !== revision ||
      !Number.isSafeInteger(version.size) || version.size <= 0 || version.size > 16 * 1024 * 1024 ||
      !/^[a-f0-9]{64}$/.test(version.sha256)) throw Error('Unexpected offline version');
  const bytes = await (await download(index + '?v=' + version.sha256)).arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
  if (bytes.byteLength !== version.size || hex !== version.sha256) throw Error('Incomplete offline data');
  const data = JSON.parse(new TextDecoder().decode(bytes));
  if (data.schema !== 1 || data.revision !== revision || !Array.isArray(data.rows) || !data.rows.length ||
      !data.previews) throw Error('Invalid offline records');
  return new Response(bytes, { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}

async function install() {
  // Installing into a new cache leaves the working reader intact on interruption.
  const response = await dataset();
  const cache = await caches.open(name);
  try {
    await cache.addAll([...files].map(path => new Request(path, { cache: 'reload' })));
    await cache.put(index, response);
  } catch (error) {
    await caches.delete(name);
    throw error;
  }
  await self.skipWaiting();
}

self.addEventListener('install', event => event.waitUntil(install()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  const stale = (await caches.keys()).filter(key => key.startsWith(prefix) && key !== name);
  await Promise.all(stale.map(key => caches.delete(key)));
  await self.clients.claim();
})()));

async function readerFile(path, request) {
  const cache = await caches.open(name);
  return (await cache.match(path)) || fetch(request);
}

async function navigate(request) {
  // A cached home document can look successful while every data request fails.
  if (self.navigator.onLine !== false) {
    try {
      const response = await fetch(request, { cache: 'no-store' });
      if (response.status < 500) return response;
    } catch { /* No connection. Keep the reader at its own URL. */ }
  }
  const reader = new URL(request.url).pathname.startsWith('/en/') ? '/en/offline/' : '/offline/';
  return Response.redirect(new URL(reader, self.location.origin).href, 302);
}

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  const path = url.pathname.replace(/\/index\.html$/, '/');
  if (path === index || files.has(path)) event.respondWith(readerFile(path, req));
  else if (req.mode === 'navigate' && (path.endsWith('/') || path.endsWith('/index.html'))) {
    event.respondWith(navigate(req));
  }
});
