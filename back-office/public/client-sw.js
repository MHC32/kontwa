// The customer's space when the connection is cut. The network always comes first: this only answers when it does not.
// The payment code is worked out by the page itself (src/client/pay-code.ts): it needs the page, not the server.
const CACHE = 'kontwa-client'
const KEPT = /^\/(client\/|assets\/|favicon|caisse-\d+\.png|api\/customer\/me$|api\/images\/)/

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

async function answer(request) {
  const cache = await caches.open(CACHE)
  try {
    const fresh = await fetch(request)
    if (fresh.ok) await cache.put(request, fresh.clone())
    return fresh
  } catch (error) {
    const kept = await cache.match(request, { ignoreVary: true, ignoreSearch: new URL(request.url).pathname === '/client/' })
    if (kept) return kept
    throw error
  }
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (event.request.method === 'GET' && url.origin === self.location.origin && KEPT.test(url.pathname)) event.respondWith(answer(event.request))
})
