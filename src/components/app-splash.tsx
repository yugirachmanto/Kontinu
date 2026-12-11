import { JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google'
import type { ReactNode } from 'react'
import pkg from '../../package.json'
import { SplashGate } from './splash-gate'

// Font splash saja; dipasang lewat variabel agar huruf aplikasi (huruf bawaan perangkat) tidak berubah.
// next/font menyimpan berkasnya di aplikasi sendiri, jadi tetap tersedia tanpa internet setelah termuat.
const sans = Plus_Jakarta_Sans({ subsets: ['latin'], weight: ['500', '700'], variable: '--font-ks-sans', display: 'swap' })
const mono = JetBrains_Mono({ subsets: ['latin'], weight: ['500'], variable: '--font-ks-mono', display: 'swap' })

/**
 * Splash Kontinu untuk POS dan back office: tampil saat aplikasi dibuka atau dimuat ulang.
 * waitForReady: tunggu penanda siap dari halaman (useSplashReady), dipakai POS yang memuat datanya
 * di perangkat. Tanpa itu splash menutup setelah intro, karena halaman back office sudah tersusun di server.
 */
export function AppSplash({ children, waitForReady = false }: { children: ReactNode; waitForReady?: boolean }) {
  return (
    <SplashGate version={`v${pkg.version}`} waitForReady={waitForReady} className={`ks-fonts ${sans.variable} ${mono.variable}`}>
      {children}
    </SplashGate>
  )
}
