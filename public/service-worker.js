// Service Worker for Smart Traders Premium
const CACHE_PREFIX = 'dsmart-traders-premium-';
const CACHE_NAME = `${CACHE_PREFIX}v6`;
const SCOPE = new URL(self.registration.scope);
const urlsToCache = [
  '/offline.html',
  '/custom-logos/gilded-porcelain-180-install-fullbleed.png',
  '/custom-logos/gilded-porcelain-192.png',
  '/custom-logos/gilded-porcelain-192-install.png',
  '/custom-logos/gilded-porcelain-512-install.png',
  '/custom-logos/gilded-porcelain-512-install-fullbleed-maskable.png',
].map(path => new URL(path.slice(1), SCOPE).href);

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
          if (cacheName.startsWith(CACHE_PREFIX) && cacheName !== CACHE_NAME) {
            return caches.delete(cacheName);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

const notifyClients = async (payload) => {
  const clients = await self.clients.matchAll({ type: 'window' });
  clients.forEach((client) => client.postMessage(payload));
};

// Fetch event - Network First for navigation, Cache First for stable assets
self.addEventListener('fetch', (event) => {
  const requestUrl = new URL(event.request.url);

  if (event.request.method !== 'GET' || requestUrl.origin !== SCOPE.origin || !requestUrl.pathname.startsWith(SCOPE.pathname)) {
    return;
  }

  // Never serve a previous manifest or cache authenticated trading API responses.
  const path = requestUrl.pathname.slice(SCOPE.pathname.length);
  if (path === 'manifest.json' || path === 'admin-manifest.json' || path.startsWith('api/')) return;

  // Navigation requests (HTML) - always use network so deployed app shell stays fresh.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          return response;
        })
        .catch(() => {
          return caches.open(CACHE_NAME).then(cache => cache.match(new URL('offline.html', SCOPE).href)).then((response) => response || Response.error());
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
      caches.open(CACHE_NAME).then(cache => cache.match(event.request))
        .then((response) => {
          return response || fetch(event.request);
        })
    );
  }
});
