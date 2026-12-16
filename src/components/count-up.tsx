'use client'

import { useEffect, useRef, useState } from 'react'
import { countFrame, COUNT_UP_MS } from '@/lib/count-up'
import { formatRupiah } from '@/lib/menu'

const number = new Intl.NumberFormat('id-ID')

/**
 * Angka kartu Ringkasan. Saat halaman pertama dibuka angka langsung tampil; bila nilainya berubah
 * (muat ulang otomatis), angka bergerak dari nilai lama ke nilai baru. Diam bila kurangi gerak.
 */
export function CountUp({ value, rupiah = false }: { value: number; rupiah?: boolean }) {
  const [shown, setShown] = useState(value)
  const last = useRef(value)

  useEffect(() => {
    const from = last.current
    last.current = value
    if (from === value) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(value)
      return
    }
    const start = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      setShown(countFrame(from, value, now - start))
      if (now - start < COUNT_UP_MS) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [value])

  const text = rupiah ? formatRupiah(shown) : number.format(shown)
  // Pembaca layar langsung mendapat nilai akhir, bukan angka yang sedang bergerak.
  return (
    <>
      <span aria-hidden="true">{text}</span>
      <span className="sr-only">{rupiah ? formatRupiah(value) : number.format(value)}</span>
    </>
  )
}
