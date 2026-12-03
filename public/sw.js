const CACHE_NAME = 'stnet-id-cache-v2';
const ASSETS = [
  '/',
  '/index.html',
  '/logout.html',
  '/forcelogout.html',
  '/profile.html',
  '/dashboard/',
  '/english-test.html',
  '/404.html',
  '/CSS/brand.css',
  '/CSS/staff.css',
  '/CSS/footer.css',
  '/CSS/404.css',
  '/JavaScript/viewport-fix.js',
  '/JavaScript/mobile-menu.js',
  '/JavaScript/pwa.js',
  '/img/STNETIDApp_16.png',
  '/img/STNETIDApp_32.png',
  '/img/STNETIDApp_180.png',
  '/img/STNETIDApp_192.png',
  '/img/STNETIDApp_512.png',
  '/img/STNETLOGO.png',
  '/img/fav.ico',
  '/img/fav.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS).catch(err => {
        console.warn('Pre-caching some assets failed: ', err);
      });
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  // Only handle GET requests and local requests
  if (event.request.method !== 'GET' || !event.request.url.startsWith(self.location.origin)) {
    return;
  }

  // Never cache API responses (authenticated, per-user data)
  if (new URL(event.request.url).pathname.startsWith('/api/')) {
    return;
  }

  // Exclude Auth0 requests or non-static external endpoints
  if (event.request.url.includes('auth.stnetradio.com') || event.request.url.includes('/.well-known/')) {
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        // Fetch fresh copy in the background to update the cache (stale-while-revalidate)
        fetch(event.request).then((networkResponse) => {
          if (networkResponse.status === 200) {
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, networkResponse);
            });
          }
        }).catch(() => {/* Ignore network errors */});
        return cachedResponse;
      }

      return fetch(event.request).then((networkResponse) => {
        if (!networkResponse || networkResponse.status !== 200 || networkResponse.type !== 'basic') {
          return networkResponse;
        }

        const responseToCache = networkResponse.clone();
        caches.open(CACHE_NAME).then((cache) => {
          cache.put(event.request, responseToCache);
        });

        return networkResponse;
      }).catch(() => {
        // Fallback for document pages if offline
        if (event.request.mode === 'navigate') {
          return caches.match('/404.html');
        }
      });
    })
  );
});
