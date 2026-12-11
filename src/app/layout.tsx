import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import { AuthLinkReceiver } from '@/components/auth-link-receiver'
import { BootMarker } from '@/components/splash-gate'
import './globals.css'

// Huruf bawaan perangkat (Segoe UI di Windows, Roboto di Android): tidak perlu diunduh, jalan offline.
export const metadata: Metadata = { title: 'Kontinu POS' }
// cover: jarak aman (garis gestur iPhone, status bar) terbaca lewat env(safe-area-inset-*).
export const viewport: Viewport = { themeColor: '#f0f2f5', viewportFit: 'cover' }

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id">
      <body className="antialiased">
        {children}
        <AuthLinkReceiver />
        <BootMarker />
      </body>
    </html>
  )
}
