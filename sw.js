/* Kashi walk: offline shell.
   Caches the app itself (HTML, CSS, JS, icons) so a cold open with no signal still
   shows the map frame, the place data and the route stop list.
   Map tiles and place photos are cached only as the visitor actually views them.
   Live routes (OSRM) and live weather are never cached: they need a connection. */
const VERSION = 'v4';
const SHELL = 'kashi-shell-' + VERSION;
const RUNTIME = 'kashi-runtime-' + VERSION;
const SHELL_FILES = [
  './',
  './index.html',
  './landmarks.js',
  './vendor/leaflet.css',
  './vendor/MarkerCluster.css',
  './vendor/leaflet.js',
  './vendor/leaflet.markercluster.js',
  './vendor/images/marker-icon.png',
  './vendor/images/marker-icon-2x.png',
  './vendor/images/marker-shadow.png',
  './vendor/images/layers.png',
  './vendor/images/layers-2x.png'
];
const MAX_TILES = 300;
const MAX_RUNTIME = 120;
const TILE_HOSTS = ['tile.openstreetmap.org', 'a.tile.openstreetmap.org', 'b.tile.openstreetmap.org',
  'c.tile.openstreetmap.org', 'server.arcgisonline.com'];
const isTile = u => TILE_HOSTS.some(h => u.hostname === h || u.hostname.endsWith('.' + h));

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    await Promise.all(SHELL_FILES.map(f => c.add(new Request(f, {cache: 'reload'})).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keep = [SHELL, RUNTIME];
    const names = await caches.keys();
    await Promise.all(names.filter(n => !keep.includes(n)).map(n => caches.delete(n)));
    await self.clients.claim();
  })());
});

async function trim(cacheName, max) {
  const c = await caches.open(cacheName);
  const keys = await c.keys();
  if (keys.length <= max) return;
  for (const k of keys.slice(0, keys.length - max)) await c.delete(k);
}

async function cacheFirst(request, cacheName, max) {
  const c = await caches.open(cacheName);
  const hit = await c.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res && (res.ok || res.type === 'opaque')) {
    await c.put(request, res.clone());
    trim(cacheName, max);
  }
  return res;
}

/* Network first, cache as the offline fallback. A shared link must open the
   build that is live now, not the one this device happened to cache last time:
   the old stale-while-revalidate path meant a returning visitor saw yesterday's
   page and had to reload. Online, the network always wins; offline, the cache
   answers. */
async function networkFirst(request, cacheName) {
  const c = await caches.open(cacheName || SHELL);
  try {
    const res = await fetch(request, {cache: 'no-store'});
    if (res && (res.ok || res.type === 'opaque')) c.put(request, res.clone());
    return res;
  } catch (e) {
    const hit = await c.match(request);
    if (hit) return hit;
    throw e;
  }
}

async function networkFirstNavigation(request) {
  try {
    const res = await networkFirst(request, SHELL);
    if (res && res.ok) {
      const c = await caches.open(SHELL);
      c.put('./index.html', res.clone());
    }
    return res;
  } catch (e) {
    const c = await caches.open(SHELL);
    return (await c.match('./index.html')) || (await c.match('./')) || Response.error();
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (req.mode === 'navigate') { e.respondWith(networkFirstNavigation(req)); return; }

  if (url.origin === self.location.origin) {
    if (url.pathname.endsWith('/sw.js')) return;
    e.respondWith(networkFirst(req, SHELL));
    return;
  }

  if (isTile(url)) { e.respondWith(cacheFirst(req, RUNTIME, MAX_TILES)); return; }

  // Place photos from Wikimedia Commons and web fonts: keep what was viewed.
  if (url.hostname.endsWith('wikimedia.org') || url.hostname.endsWith('fonts.gstatic.com') ||
      url.hostname.endsWith('fonts.googleapis.com')) {
    e.respondWith(cacheFirst(req, RUNTIME, MAX_RUNTIME));
    return;
  }

  // Live routing, weather and anything else: always the network, never cached.
});
