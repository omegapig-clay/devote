const CACHE_NAME = 'devote-pwa-v94';
const ASSETS = [
  './',
  './index.html',
  './styles.css?v=94',
  './base-content.js?v=94',
  './app.js?v=94',
  './js/crypto.js?v=94',
  './js/reminders.js?v=94',
  './js/ritual.js?v=94',
  './js/sync.js?v=94',
  './js/qr.js?v=94',
  './js/guide.js?v=94',
  './js/voice.js?v=94',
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

// Network-first with offline cache fallback so updates arrive immediately when online
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
