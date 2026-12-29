// On a phone: keeps Ant's pages, the last state and the photos, so Ant still opens when the PC can't be
// reached. Not used in the Ant window on the PC.
const SHELL = 'ant-shell-2', DATA = 'ant-data-1', PICS = 'ant-photos-1';
const FILES = ['/', '/app.js', '/style.css', '/hill.js', '/live.js', '/tour.js', '/buddy.js', '/phone.js', '/phone.css', '/favicon.svg',
  '/manifest.webmanifest', '/icons/apple-touch-icon.png', '/icons/icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => ![SHELL, DATA, PICS].includes(k)).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// the PC may be off or asleep: give up on it after a few seconds and use what was kept
function fetchSoon(req, ms) {
  return new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error('slow')), ms);
    fetch(req).then(r => { clearTimeout(t); ok(r); }, e => { clearTimeout(t); no(e); });
  });
}

async function networkFirst(req, store, ms, key) {
  const cache = await caches.open(store);
  try {
    const res = await fetchSoon(req, ms);
    if (res.ok) cache.put(key || req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(key || req);
    if (hit) return hit;
    throw err;
  }
}

// the last state Ant sent, marked so the page can say it is not live
async function lastState(req) {
  const cache = await caches.open(DATA);
  try {
    const res = await fetchSoon(req, 6000);
    if (res.ok) cache.put('/api/state', res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match('/api/state');
    if (!hit) throw err;
    const headers = new Headers(hit.headers);
    headers.set('X-Ant-Offline', hit.headers.get('Date') || '1');
    return new Response(await hit.blob(), { status: 200, headers });
  }
}

async function photo(req) {
  const cache = await caches.open(PICS);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/photos/')) return e.respondWith(photo(req));
  if (url.pathname === '/api/state') return e.respondWith(lastState(req));
  if (url.pathname.startsWith('/api/')) return;                      // everything else is live only
  if (url.pathname.startsWith('/p/')) return;                        // a project's page: straight from the PC
  if (req.mode === 'navigate') return e.respondWith(networkFirst(req, SHELL, 4000, '/'));
  e.respondWith(networkFirst(req, SHELL, 6000, url.pathname));
});

// a reminder from Ant on the PC (encrypted on the way; the browser hands it over decrypted)
self.addEventListener('push', e => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { /* not JSON: show the plain words below */ }
  e.waitUntil(self.registration.showNotification(m.title || 'Ant', {
    body: m.body || 'Time for a small task.',
    tag: m.tag || 'ant',
    icon: '/icons/icon-192.png',
    data: { do: m.do || 'today' },
  }));
});

// tapping it opens Ant there
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const what = (e.notification.data || {}).do || 'today';
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (open.length) {
      await open[0].focus();
      open[0].postMessage({ do: what });
      return;
    }
    await self.clients.openWindow('/?do=' + encodeURIComponent(what) + '#/today');
  })());
});
