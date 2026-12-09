'use client'

import { useState } from 'react'
import { formatRupiah } from '@/lib/menu'

export interface ChartBar {
  key: string
  /** Label sumbu bawah (pendek). */
  label: string
  /** Judul tooltip (lengkap). */
  title: string
  value: number
  receipts: number
}

const rupiahShort = (v: number) => {
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toLocaleString('id-ID', { maximumFractionDigits: 1 })} M`
  if (v >= 1_000_000) return `${(v / 1_000_000).toLocaleString('id-ID', { maximumFractionDigits: 1 })} jt`
  if (v >= 1_000) return `${(v / 1_000).toLocaleString('id-ID', { maximumFractionDigits: 0 })} rb`
  return String(v)
}

/** Skala sumbu: kelipatan 1, 2, 5 × 10^n supaya garis bantu bulat. */
function niceMax(max: number): number {
  if (max <= 0) return 1
  const step = 10 ** Math.floor(Math.log10(max))
  for (const m of [1, 2, 2.5, 5, 10]) if (m * step >= max) return m * step
  return 10 * step
}

/**
 * Grafik batang satu seri (Penjualan Bersih). Satu warna merek, batang tipis dengan ujung
 * membulat di atas, garis bantu samar, tooltip saat diarahkan atau difokus, dan tabel untuk pembaca layar.
 */
export function SalesChart({ bars, caption, labelEvery = 1 }: { bars: readonly ChartBar[]; caption: string; labelEvery?: number }) {
  const [active, setActive] = useState<number | null>(null)
  const top = niceMax(Math.max(0, ...bars.map(b => b.value)))
  const ticks = [top, top / 2, 0]
  const shown = active === null ? null : bars[active]

  return (
    <figure className="space-y-3">
      <div className="flex gap-2">
        {/* Sumbu nilai */}
        <div className="small flex h-56 w-12 shrink-0 flex-col justify-between text-right text-ink-muted" aria-hidden="true">
          {ticks.map(t => (
            <span key={t} className="-translate-y-2 font-mono text-[11px] leading-4 first:translate-y-0 last:translate-y-0">
              {rupiahShort(t)}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          {/* Garis bantu */}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-56" aria-hidden="true">
            {ticks.map((t, i) => (
              <div key={t} className="absolute inset-x-0 border-t border-line" style={{ top: `${(i / (ticks.length - 1)) * 100}%` }} />
            ))}
          </div>
          <div className="relative flex h-56 items-end gap-[2px]" onMouseLeave={() => setActive(null)}>
            {bars.map((bar, i) => {
              const height = (bar.value / top) * 100
              return (
                <button
                  key={bar.key}
                  type="button"
                  className="group flex h-full min-w-0 flex-1 items-end justify-center outline-none"
                  aria-label={`${bar.title}: ${formatRupiah(bar.value)}, ${bar.receipts} transaksi`}
                  onMouseEnter={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                >
                  <span
                    className={`block w-full max-w-10 rounded-t-[4px] transition-colors ${active === i ? 'bg-brand-strong' : 'bg-brand'} group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-accent`}
                    style={{
                      height: bar.value > 0 ? `max(${height}%, 2px)` : '0',
                    }}
                  />
                </button>
              )
            })}
          </div>
          {/* Label sumbu waktu */}
          <div className="mt-2 flex gap-[2px]" aria-hidden="true">
            {bars.map((bar, i) => (
              <span key={bar.key} className="relative h-4 min-w-0 flex-1">
                {/* Label boleh lebih lebar dari batangnya; diletakkan di tengah batang. */}
                {i % labelEvery === 0 && (
                  <span className="absolute left-1/2 -translate-x-1/2 font-mono text-[11px] leading-4 whitespace-nowrap text-ink-muted">
                    {bar.label}
                  </span>
                )}
              </span>
            ))}
          </div>
          {shown && (
            <div
              role="status"
              className="pointer-events-none absolute top-0 z-10 rounded-md border border-line bg-surface-200 px-3 py-2 shadow-md"
              style={{
                left: `${((active! + 0.5) / bars.length) * 100}%`,
                transform: `translateX(${active! / bars.length > 0.6 ? '-100%' : active! / bars.length < 0.4 ? '0' : '-50%'})`,
              }}
            >
              <p className="small whitespace-nowrap text-ink-muted">{shown.title}</p>
              <p className="font-mono font-semibold whitespace-nowrap">{formatRupiah(shown.value)}</p>
              <p className="small whitespace-nowrap text-ink-muted">{shown.receipts} transaksi</p>
            </div>
          )}
        </div>
      </div>
      <details className="small">
        <summary className="cursor-pointer text-ink-muted hover:text-ink">Lihat Tabel</summary>
        <table className="data-table mt-2">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              <th scope="col">Waktu</th>
              <th scope="col" className="text-right">
                Penjualan Bersih
              </th>
              <th scope="col" className="text-right">
                Transaksi
              </th>
            </tr>
          </thead>
          <tbody>
            {bars.map(bar => (
              <tr key={bar.key}>
                <td>{bar.title}</td>
                <td className="text-right font-mono">{formatRupiah(bar.value)}</td>
                <td className="text-right font-mono">{bar.receipts}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  )
}
