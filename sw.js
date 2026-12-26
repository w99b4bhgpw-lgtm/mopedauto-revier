// Macht die App offline startbar und merkt sich bereits gesehene Kartenteile.
const SHELL = 'revier-app-1', TILES = 'revier-karte-1', MAX = 1500;
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'core.js', 'manifest.webmanifest', 'lib/maplibre-gl.js', 'lib/maplibre-gl.css',
  'lib/h3-js.umd.js', 'lib/barlow-500.woff2', 'lib/barlow-600.woff2', 'lib/barlow-700.woff2', 'icons/icon-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(
  ks.filter(k => k.startsWith('revier-') && k !== SHELL && k !== TILES).map(k => caches.delete(k)))).then(() => self.clients.claim())));

async function networkFirst(req, name) {
  const c = await caches.open(name);
  try { const r = await fetch(req); if (r.ok) await c.put(req, r.clone()).catch(() => {}); return r; }
  catch (err) { const hit = await c.match(req, { ignoreSearch: true }); if (hit) return hit; throw err; }
}
let puts = 0;
async function cacheFirst(req) {
  const c = await caches.open(TILES), hit = await c.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok) {
    await c.put(req, r.clone()).catch(() => {});
    if (++puts % 100 === 0) { const ks = await c.keys(); await Promise.all(ks.slice(0, Math.max(0, ks.length - MAX)).map(k => c.delete(k))); }
  }
  return r;
}
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url);
  if (u.origin === location.origin) e.respondWith(networkFirst(e.request, SHELL));
  else if (u.hostname === 'tiles.openfreemap.org')
    e.respondWith(/\.(pbf|png|webp)$/.test(u.pathname) ? cacheFirst(e.request) : networkFirst(e.request, TILES));
});
