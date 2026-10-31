const CACHE_NAME = 'kiwidoro-v3';
const ASSETS_TO_CACHE = [
    './',
    './index.html',
    './css/theme.css',
    './css/hud.css',
    './js/app.js',
    './js/accrual.js',
    './js/badges.js',
    './js/hardware.js',
    './js/storage.js',
    './js/store.js',
    './kiwi.png',
    './kiwi-192.png',
    './strawberry.png',
    './strawberry-192.png',
    './manifest.json'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => {
            return cache.addAll(ASSETS_TO_CACHE);
        })
    );
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((cacheNames) => {
            return Promise.all(
                cacheNames.map((name) => {
                    if (name !== CACHE_NAME) {
                        return caches.delete(name);
                    }
                })
            );
        })
    );
    self.clients.claim();
});

// Sıfır internet önbellekleme (Offline-first)
self.addEventListener('fetch', (event) => {
    if (event.request.method !== 'GET') return;

    const url = new URL(event.request.url);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

    event.respondWith(
        caches.match(event.request).then((cachedResponse) => {
            if (cachedResponse) return cachedResponse;

            return fetch(event.request).then((fetchRes) => {
                if (fetchRes && fetchRes.status === 200) {
                    const resClone = fetchRes.clone();
                    caches.open(CACHE_NAME).then((cache) => {
                        cache.put(event.request, resClone);
                    });
                }
                return fetchRes;
            }).catch(() => {
                if (event.request.mode === 'navigate') {
                    return caches.match('./index.html');
                }
            });
        })
    );
});
