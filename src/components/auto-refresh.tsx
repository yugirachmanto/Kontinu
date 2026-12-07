'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'

/** Memuat ulang data halaman berkala selama komponen ini tampil, misalnya menunggu tablet dipasang. */
export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter()
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), seconds * 1000)
    return () => clearInterval(timer)
  }, [router, seconds])
  return null
}
