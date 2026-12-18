// Offline shell. Code is fetched fresh when online (so updates arrive), cached copy is the fallback.
const CACHE = 'flowdesk-v2';
const SHELL = ['./', 'index.html', 'css/app.css', 'manifest.webmanifest', 'js/main.js', 'js/chart.js', 'js/engine.js', 'js/feeds.js', 'js/studies.js', 'js/ta.js', 'js/dom.js', 'js/symbols.js', 'js/store.js', 'js/server.js', 'js/heat.js', 'fonts/inter.woff2', 'fonts/roboto-mono.woff2', 'icons/icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // exchange data is never cached
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
