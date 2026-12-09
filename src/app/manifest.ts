import type { MetadataRoute } from 'next'

/** Manifest aplikasi: tablet kasir bisa memasang Kontinu dan membukanya langsung ke layar kasir. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/kasir',
    name: 'Kontinu POS',
    short_name: 'Kontinu',
    description: 'Kasir dan back office Kontinu.',
    lang: 'id',
    start_url: '/kasir',
    scope: '/',
    display: 'standalone',
    background_color: '#075e54',
    theme_color: '#f0f2f5',
    icons: [
      { src: '/ikon/ikon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/ikon/ikon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/ikon/ikon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
