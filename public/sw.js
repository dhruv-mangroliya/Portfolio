// Service worker for the installed dashboard app ("Trackers").
//  • /assets/* (hashed, never change) are kept after the first load, so the app opens fast.
//  • Pages always come from the network first, so a new version shows up right after a deploy;
//    with no connection, the last copy of the app is shown (it then says it can't reach the server).
//  • API calls and other sites are never cached or touched.
const VERSION = 'v2';
const SHELL = `shell-${VERSION}`;
const ASSETS = 'assets';
const MAX_ASSETS = 80;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== SHELL && key !== ASSETS) await caches.delete(key);
      await self.clients.claim();
    })()
  );
});

async function trim(cache) {
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_ASSETS))) await cache.delete(k);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(
      (async () => {
        const cache = await caches.open(ASSETS);
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone()).then(() => trim(cache));
        return res;
      })()
    );
    return;
  }

  if (req.mode === 'navigate' && /^\/(admin|others|app)(\/|$)/.test(url.pathname)) {
    e.respondWith(
      (async () => {
        const cache = await caches.open(SHELL);
        try {
          const res = await fetch(req);
          if (res.ok) cache.put('/app-shell', res.clone());
          return res;
        } catch {
          return (await cache.match('/app-shell')) ?? new Response('<!doctype html><meta name="viewport" content="width=device-width"><body style="font-family:system-ui;padding:40px;text-align:center"><h1>You’re offline</h1><p>Connect to the internet and open the app again.</p>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        }
      })()
    );
  }
});
