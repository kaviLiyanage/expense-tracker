const CACHE_NAME = 'expense-app-v7';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'config.js', 'manifest.json', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', event => {
    self.skipWaiting();
    event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(FILES)));
});

self.addEventListener('activate', event => {
    event.waitUntil(caches.keys().then(keys => Promise.all(
        keys.filter(k => k.startsWith('expense-app-') && k !== CACHE_NAME).map(k => caches.delete(k))
    )));
});

// Network first, so your updates show up; cache is used when offline
self.addEventListener('fetch', event => {
    const { origin } = new URL(event.request.url);
    // Leave database and sign-in traffic alone
    if (event.request.method !== 'GET' || ![self.location.origin, 'https://www.gstatic.com'].includes(origin)) return;
    event.respondWith(
        fetch(event.request).then(response => {
            if (response.ok) {
                const copy = response.clone();
                caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
            }
            return response;
        }).catch(() => caches.match(event.request))
    );
});
