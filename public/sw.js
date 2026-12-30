// Lets Vallam be installed from the browser, and opens its screens when the connection drops. The screens are
// always fetched fresh when there is a connection; the books themselves are never kept here.
const KEEP = 'vallam-screens';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((k) => k.startsWith('vallam-') && k !== KEEP).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith((async () => {
    try {
      const r = await fetch(e.request);
      if (r.ok && r.type === 'basic') { const c = r.clone(); e.waitUntil(caches.open(KEEP).then((k) => k.put(e.request, c))); }
      return r;
    } catch (err) {
      const old = await caches.match(e.request, { ignoreSearch: true }) || (e.request.mode === 'navigate' && (await caches.match('/app') || await caches.match('/')));
      if (old) return old;
      throw err;
    }
  })());
});
