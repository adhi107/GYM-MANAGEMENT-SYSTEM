const cacheName = 'formline-shell-v2';
const shellAssets = ['/fitness-zone-icon-192.png','/fitness-zone-icon-512.png','/app.webmanifest'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shellAssets)));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('formline-shell-') && key !== cacheName).map(key => caches.delete(key)))));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(() => new Response('<meta name="viewport" content="width=device-width"><title>Fitness Zone Attili Offline</title><body style="margin:10%;font-family:system-ui;background:#141519;color:#fff"><h1>You are offline</h1><p>Reconnect to open Fitness Zone Attili.</p><a href="/" style="color:#c7f861">Try again</a></body>', {headers:{'Content-Type':'text/html;charset=utf-8'}})));
  } else if (shellAssets.includes(url.pathname)) {
    event.respondWith(caches.match(event.request).then(response => response || fetch(event.request)));
  }
});

