// Keeps the whole app on the phone. Songs live in IndexedDB and never pass through here.
const VERSION = '6fcc0f27ef';
const FILES = ["./","credits.txt","fonts/OFL.txt","fonts/figtree-latin-ext.woff2","fonts/figtree-latin.woff2","fonts/forum-latin-ext.woff2","fonts/forum-latin.woff2","icons/icon-192.png","icons/icon-512.png","icons/maskable-512.png","js/app.js","js/calibrate.js","js/clock.js","js/db.js","js/engine/analyze.js","js/engine/beats.js","js/engine/chart.js","js/engine/events.js","js/engine/features.js","js/engine/fft.js","js/engine/melody.js","js/engine/mood.js","js/engine/net.bin","js/engine/net.js","js/engine/util.js","js/game.js","js/importer.js","js/judge.js","js/render.js","js/scene.js","js/skyline.js","js/tags.js","js/tapmath.js","js/theme.js","js/ui.js","js/worker.js","manifest.webmanifest","style.css"];
const CACHE = `yakamoz-${VERSION}`;
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
    .catch(async err => { await caches.delete(CACHE); throw err; })); // all or nothing
  // Takes over at once: waiting for every open copy to close kept phones on an old version.
  // Pages that are open keep the code they started with; app.js reloads them when nothing is going on.
  // Until then they may start the new js/worker.js: keep its messages the same, and give net.bin a new name if its format changes.
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('yakamoz-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.open(CACHE).then(c => c.match(key, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
