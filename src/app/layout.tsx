import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import '@fontsource/plus-jakarta-sans/400.css'
import '@fontsource/plus-jakarta-sans/500.css'
import '@fontsource/plus-jakarta-sans/600.css'
import '@fontsource/plus-jakarta-sans/700.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import { AuthLinkReceiver } from '@/components/auth-link-receiver'
import './globals.css'

export const metadata: Metadata = { title: 'Kontinu POS' }
export const viewport: Viewport = { themeColor: '#f7f6f0' }

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id">
      <body>
        {children}
        <AuthLinkReceiver />
      </body>
    </html>
  )
}
