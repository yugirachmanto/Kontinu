import { JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google'
import type { ReactNode } from 'react'
import { SplashGate } from '@/components/splash-gate'
import pkg from '../../../package.json'

// Font splash saja; dipasang lewat variabel agar huruf aplikasi (huruf bawaan perangkat) tidak berubah.
// next/font menyimpan berkasnya di aplikasi sendiri, jadi tetap tersedia tanpa internet setelah termuat.
const sans = Plus_Jakarta_Sans({ subsets: ['latin'], weight: ['500', '700'], variable: '--font-ks-sans', display: 'swap' })
const mono = JetBrains_Mono({ subsets: ['latin'], weight: ['500'], variable: '--font-ks-mono', display: 'swap' })

export default function KasirLayout({ children }: { children: ReactNode }) {
  return (
    <SplashGate version={`v${pkg.version}`} className={`ks-fonts ${sans.variable} ${mono.variable}`}>
      {children}
    </SplashGate>
  )
}
