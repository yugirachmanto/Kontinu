'use client'

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import KontinuSplash from './KontinuSplash'

/** Splash sudah tampil di dokumen ini; modul dimuat ulang hanya saat aplikasi dibuka atau dimuat ulang. */
let played = false

const SplashReady = createContext<(() => void) | null>(null)

/** Batas aman: splash tidak pernah menutupi kasir lebih lama dari ini walau penanda siap tidak datang. */
const maxWaitMs = 10_000

/**
 * Splash POS: tampil sekali saat aplikasi kasir dibuka atau dimuat ulang, menunggu sampai
 * pemuatan awal kasir selesai (lihat useSplashReady), lalu memudar. Tidak tampil saat kasir
 * dibuka dari back office lewat navigasi di dalam aplikasi.
 */
export function SplashGate({ children, version, className }: { children: ReactNode; version?: string; className?: string }) {
  const [ready, setReady] = useState(false)
  const [splash, setSplash] = useState(true)
  const markReady = useCallback(() => setReady(true), [])
  const decided = useRef(false)

  useLayoutEffect(() => {
    if (decided.current) return // efek dijalankan dua kali di mode pengembangan
    decided.current = true
    // Hanya bila dokumen ini memang dimuat di halaman ini (buka aplikasi atau muat ulang), bukan sampai
    // ke sini lewat navigasi di dalam aplikasi, dan hanya sekali per dokumen.
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    const loadedHere = !nav || new URL(nav.name).pathname === window.location.pathname
    if (played || !loadedHere) setSplash(false)
    played = true
  }, [])

  useEffect(() => {
    const t = window.setTimeout(() => setReady(true), maxWaitMs)
    return () => window.clearTimeout(t)
  }, [])

  return (
    <SplashReady.Provider value={markReady}>
      <div className={`contents ${className ?? ''}`}>
        {children}
        {splash && <KontinuSplash ready={ready} version={version} onDone={() => setSplash(false)} />}
      </div>
    </SplashReady.Provider>
  )
}

/** Tandai pemuatan awal kasir selesai (sesi, data outlet, dan menu bila shift terbuka). */
export function useSplashReady(done: boolean) {
  const mark = useContext(SplashReady)
  useEffect(() => {
    if (done) mark?.()
  }, [done, mark])
}
