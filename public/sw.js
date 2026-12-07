// Service worker kasir: halaman /kasir dan berkasnya disimpan di tablet supaya kasir tetap
// bisa dibuka tanpa internet. Selalu coba jaringan dulu (data dan kode tetap segar), lalu
// salinan bila tidak tersambung. Hanya mengatur halaman di bawah /kasir; API Supabase (domain
// lain) tidak disentuh. Data penjualan disimpan aplikasi di IndexedDB, bukan di sini.

const CACHE = 'kontinu-kasir-v1'

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', event => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key)
      await self.clients.claim()
    })(),
  )
})

// Halaman meminta berkas yang sudah termuat sebelum service worker aktif disimpan juga.
self.addEventListener('message', event => {
  if (event.data?.type !== 'cache' || !Array.isArray(event.data.urls)) return
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE)
      for (const url of event.data.urls) {
        try {
          if (new URL(url, self.location.origin).origin !== self.location.origin) continue
          const response = await fetch(url, { credentials: 'same-origin' })
          if (response.ok && !response.redirected) await cache.put(url, response)
        } catch {
          // Lewati; tersimpan nanti saat dimuat lagi.
        }
      }
    })(),
  )
})

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith('/_next/webpack-hmr')) return

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE)
      try {
        const response = await fetch(request)
        // Pengalihan (misalnya ke halaman masuk) tidak disimpan sebagai halaman kasir.
        if (response.ok && !response.redirected && response.type === 'basic') await cache.put(request, response.clone())
        return response
      } catch (error) {
        const saved = await cache.match(request, { ignoreVary: true })
        if (saved) return saved
        if (request.mode === 'navigate') {
          const page = await cache.match('/kasir', { ignoreVary: true })
          if (page) return page
        }
        throw error
      }
    })(),
  )
})
