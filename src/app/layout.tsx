import type { Metadata, Viewport } from 'next'
import { Inter } from 'next/font/google'
import type { ReactNode } from 'react'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import { AuthLinkReceiver } from '@/components/auth-link-receiver'
import './globals.css'

// Sama dengan ByteSuite. next/font menyimpan berkasnya bersama aplikasi, jadi tetap jalan offline.
const inter = Inter({ subsets: ['latin'], variable: '--font-inter' })

export const metadata: Metadata = { title: 'Kontinu POS' }
export const viewport: Viewport = { themeColor: '#f7f6f0' }

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id" className={inter.variable}>
      <body className="antialiased">
        {children}
        <AuthLinkReceiver />
      </body>
    </html>
  )
}
