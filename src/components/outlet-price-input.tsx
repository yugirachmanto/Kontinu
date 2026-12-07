'use client'

import { CircleAlert } from 'lucide-react'
import { useState } from 'react'
import { formatAmount, formatRupiah, parsePrice } from '@/lib/menu'

interface Props {
  name: string
  label: string
  /** Harga dasar menu. */
  base: number
  defaultValue: number | null
  /** Teks saat kosong; bawaan menyebut harga dasar yang diikuti. */
  placeholder?: string
}

/**
 * Kolom harga khusus (outlet atau kanal). Harga di bawah harga dasar boleh, tetapi kolomnya
 * langsung disorot saat diketik agar salah ketik (misalnya 1.800 untuk 18.000) terlihat.
 */
export function OutletPriceInput({ name, label, base, defaultValue, placeholder }: Props) {
  const [value, setValue] = useState(defaultValue != null ? formatAmount(defaultValue) : '')
  const price = parsePrice(value)
  const below = typeof price === 'number' && price > 0 && price < base
  const warning = below ? `Di Bawah Harga Dasar ${formatRupiah(base)} (−${formatRupiah(base - price)})` : ''
  const hintId = `${name}-hint`

  return (
    <div className="relative">
      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-ink-muted">Rp</span>
      <input
        className={`field mt-0 pl-10 font-mono ${below ? 'field-warn pr-10' : ''}`}
        name={name}
        inputMode="numeric"
        aria-label={label}
        aria-describedby={below ? hintId : undefined}
        value={value}
        onChange={event => setValue(event.target.value)}
        placeholder={placeholder ?? `${formatAmount(base)} (ikut dasar)`}
      />
      {below && (
        <span
          tabIndex={0}
          className="tip tip-top absolute inset-y-0 right-0 flex w-10 items-center justify-center text-amber"
          data-tip={warning}
        >
          <CircleAlert className="size-4" aria-hidden="true" />
          <span id={hintId} className="sr-only">
            {warning}
          </span>
        </span>
      )}
    </div>
  )
}
