'use client'

import { Lightbulb } from 'lucide-react'
import { useRef } from 'react'
import { formatDay, rupiah } from '@/lib/purchasing'

export interface LastPrice {
  price: number
  vendor: string | null
  /** Tanggal PO, YYYY-MM-DD. */
  date: string
  includeTax: boolean
}

export interface AveragePrice {
  price: number
  /** Belum ada pembelian: angkanya Harga Awal. */
  initial: boolean
}

interface Props {
  id: string
  item: string
  unit: string
  last: LastPrice | undefined
  average: AveragePrice | undefined
  onPick: (price: number) => void
}

/** Tombol di samping Harga per Satuan: harga PO terakhir dan rata-rata pembelian, dipilih dengan Pakai. */
export function PriceHint({ id, item, unit, last, average, onPick }: Props) {
  const panel = useRef<HTMLDivElement>(null)
  const choices = [
    last && {
      label: 'Harga PO Terakhir',
      price: last.price,
      note: [last.vendor, formatDay(last.date), last.includeTax ? 'termasuk PPN' : null].filter(Boolean).join(' · '),
    },
    average && {
      label: average.initial ? 'Harga Awal' : 'Rata-rata Pembelian',
      price: average.price,
      note: average.initial ? 'Belum ada pembelian di outlet ini.' : 'Di outlet ini, bisa memuat biaya tambahan.',
    },
  ].filter(c => !!c)

  return (
    <>
      <button type="button" className="btn btn-ghost btn-icon tip tip-left shrink-0" data-tip="Saran Harga" aria-label="Saran Harga" popoverTarget={id}>
        <Lightbulb className="size-4" />
      </button>
      <div ref={panel} id={id} popover="auto" className="m-auto w-[min(24rem,92vw)] rounded-md border border-line bg-surface-200 p-4 text-ink shadow-lg">
        <p className="font-semibold">Saran Harga {item}</p>
        <p className="small text-ink-muted">Per {unit}</p>
        {choices.length === 0 ? (
          <p className="small mt-3">Belum ada harga untuk item ini.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line">
            {choices.map(c => (
              <li key={c.label} className="flex items-center gap-3 py-3">
                <span className="min-w-0 flex-1">
                  <span className="small block font-semibold">{c.label}</span>
                  <span className="block font-mono">{rupiah(c.price)}</span>
                  <span className="small text-ink-muted">{c.note}</span>
                </span>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    onPick(c.price)
                    panel.current?.hidePopover()
                  }}
                >
                  Pakai
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
}
