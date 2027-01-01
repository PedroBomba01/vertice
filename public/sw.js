/* Vértice Service Worker — offline-first, atualização controlada pelo usuário */
const CACHE_NAME = '__VERTICE_CACHE_NAME__';
const PRECACHE_URLS = __VERTICE_PRECACHE_URLS__;

function resolveUrl(rel) {
  return new URL(rel, self.registration.scope).toString();
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const urls = Array.isArray(PRECACHE_URLS) ? PRECACHE_URLS : ['./', './index.html'];
      const unique = Array.from(new Set(urls.map(resolveUrl)));
      await Promise.all(
        unique.map((u) =>
          cache.add(new Request(u, { cache: 'reload' })).catch(() => undefined),
        ),
      );
    }),
  );
  // Não chama skipWaiting automaticamente: o app exibe "Atualizar" e só recarrega fora da revisão.
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('vertice-pwa-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const scopePath = new URL(self.registration.scope).pathname;
  if (!url.pathname.startsWith(scopePath)) return;

  // Navegações HTML: network-first com fallback imediato ao cache offline
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(resolveUrl('./index.html'), copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match(resolveUrl('./index.html'));
          if (cached) return cached;
          const root = await caches.match(resolveUrl('./'));
          if (root) return root;
          return new Response('Sem conexão com a internet.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        }),
    );
    return;
  }

  // Assets estáticos do próprio app: cache-first com atualização em segundo plano
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(resolveUrl('./index.html')));
    }),
  );
});
