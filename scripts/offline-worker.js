// Built as /sw.js. Only the bundled reader is cached, never live pages, media or downloads.
const prefix = 'uesc-reader-';
const name = prefix + '__VERSION__';
const files = new Set(__FILES__);

async function install() {
  const cache = await caches.open(name);
  await cache.addAll([...files].map(path => new Request(path, { cache: 'reload' })));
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
  if (files.has(path)) event.respondWith(readerFile(path, req));
  else if (req.mode === 'navigate' && (path.endsWith('/') || path.endsWith('/index.html'))) {
    event.respondWith(navigate(req));
  }
});
