const CACHE_NAME = 'devote-pwa-v126';
const ASSETS = [
  './',
  './index.html',
  './styles.css?v=126',
  './base-content.js?v=126',
  './app.js?v=126',
  './js/crypto.js?v=126',
  './js/reminders.js?v=126',
  './js/ritual.js?v=126',
  './js/sync.js?v=126',
  './js/auth.js?v=126',
  './js/qr.js?v=126',
  './js/guide.js?v=126',
  './js/flock-board.js?v=126',
  './js/voice.js?v=126',
  './manifest.webmanifest?v=37',
  './icon.svg?v=28',
  './icon-512.png?v=28',
  './apple-touch-icon.png?v=28'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

// Cache-first for immutable ?v= assets (instant boot); fast network-first with 2.5s timeout for HTML navigation
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  const isNavigation = event.request.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
  const isVersionedAsset = !isNavigation && url.searchParams.has('v');

  if (isVersionedAsset) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((response) => {
          if (response && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        });
      })
    );
    return;
  }

  // HTML / unversioned: network-first with 2.5s timeout fallback to cache
  event.respondWith(
    new Promise((resolve) => {
      let settled = false;
      const done = (res) => {
        if (!settled && res) {
          settled = true;
          resolve(res);
        }
      };
      const timer = setTimeout(() => {
        caches.match(event.request).then((cached) => {
          if (cached) done(cached);
        });
      }, 2500);

      fetch(event.request)
        .then((response) => {
          clearTimeout(timer);
          if (response && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          done(response);
        })
        .catch(() => {
          clearTimeout(timer);
          caches.match(event.request).then((cached) => done(cached || Response.error()));
        });
    })
  );
});
