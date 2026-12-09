import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import { AuthLinkReceiver } from '@/components/auth-link-receiver'
import './globals.css'

// Huruf bawaan perangkat (Segoe UI di Windows, Roboto di Android): tidak perlu diunduh, jalan offline.
export const metadata: Metadata = { title: 'Kontinu POS' }
export const viewport: Viewport = { themeColor: '#f0f2f5' }

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id">
      <body className="antialiased">
        {children}
        <AuthLinkReceiver />
      </body>
    </html>
  )
}
