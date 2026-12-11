'use client'

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import KontinuSplash from './KontinuSplash'

declare global {
  interface Window {
    /** Sudah ada halaman Kontinu yang tampil di dokumen ini (navigasi di dalam aplikasi, bukan buka atau muat ulang). */
    __kontinuBooted?: boolean
  }
}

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

  useLayoutEffect(() => {
    if (window.__kontinuBooted) setSplash(false)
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

/** Di root layout: menandai dokumen ini sudah menampilkan halaman, untuk membedakan buka aplikasi dari pindah halaman. */
export function BootMarker() {
  useEffect(() => {
    window.__kontinuBooted = true
  }, [])
  return null
}
