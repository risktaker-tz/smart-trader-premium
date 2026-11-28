// Service Worker for The smart Traders PWA
const CACHE_NAME = 'dsmart-traders-secure-v15';
const urlsToCache = [
  '/manifest.json',
  '/admin-manifest.json',
  '/admin-install.html',
  '/admin-install.js',
  '/front-channel.js',
  '/custom-logos/192X192-TST.png',
  '/custom-logos/512X512-TST.png'
];

// Install event - cache resources
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => {
        return cache.addAll(urlsToCache);
      })
      .catch(() => undefined)
  );
  self.skipWaiting();
});

// Activate event - clean up old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cacheName) => {
          if (cacheName !== CACHE_NAME) {
            return caches.delete(cacheName);
          }
        })
      );
    })
  );
  return self.clients.claim();
});

const notifyClients = async (payload) => {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  clients.forEach((client) => client.postMessage(payload));
};

// Fetch event - Network First for navigation, Cache First for stable assets
self.addEventListener('fetch', (event) => {
  const requestUrl = new URL(event.request.url);

  if (requestUrl.origin !== self.location.origin) {
    return;
  }

  // Navigation requests (HTML) - always use network so deployed app shell stays fresh.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          return response;
        })
        .catch(() => {
          return caches.match('/offline.html').then((response) => response || Response.error());
        })
    );
  } else if (['script', 'style', 'worker'].includes(event.request.destination)) {
    // JS/CSS - network only. Serving stale hashed chunks is worse than failing fast.
    event.respondWith(
      fetch(event.request, { cache: 'reload' }).then((response) => {
        if (!response.ok) {
          notifyClients({ type: 'DS_CHUNK_LOAD_FAILED', url: event.request.url });
        }
        return response;
      })
    );
  } else {
    // Other requests (Assets) - Cache First
    event.respondWith(
      caches.match(event.request)
        .then((response) => {
          return response || fetch(event.request);
        })
    );
  }
});
