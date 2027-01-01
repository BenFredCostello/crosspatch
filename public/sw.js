// Keeps a copy of the app on the phone so it opens quickly, even on a poor connection.
// Pages: newest first, saved copy if that fails. Built files never change, so saved copy first.
const CACHE = 'crosspatch-1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (request.mode === 'navigate') e.respondWith(page(request));
  else if (url.pathname.includes('/assets/')) e.respondWith(asset(request));
});

async function page(request) {
  const cache = await caches.open(CACHE);
  const saved = await cache.match('./');
  const fresh = fetch(request).then((r) => {
    if (r.ok) cache.put('./', r.clone());
    return r;
  });
  if (!saved) return fresh;
  const slow = new Promise((resolve) => setTimeout(() => resolve(saved), 3000));
  return Promise.race([fresh.catch(() => saved), slow]);
}

async function asset(request) {
  const cache = await caches.open(CACHE);
  const saved = await cache.match(request);
  if (saved) return saved;
  const r = await fetch(request);
  if (r.ok) {
    await cache.put(request, r.clone());
    const keys = (await cache.keys()).filter((k) => k.url.includes('/assets/'));
    await Promise.all(keys.slice(0, Math.max(0, keys.length - 30)).map((k) => cache.delete(k)));
  }
  return r;
}
