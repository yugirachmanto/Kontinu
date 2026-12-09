import type { ReactNode } from 'react'
import { formatRupiah } from '@/lib/menu'

export interface BreakdownRow {
  key: string
  label: string
  value: number
  /** Keterangan kecil, misalnya jumlah transaksi atau porsi. */
  detail?: string
  icon?: ReactNode
}

/**
 * Rincian satu dimensi: nama, nilai, dan bagian dari total sebagai batang tipis.
 * Nilai dan persen tertulis, jadi warna batang bukan satu-satunya penanda.
 */
export function BreakdownList({ title, rows, note }: { title: string; rows: readonly BreakdownRow[]; note?: string }) {
  const total = rows.reduce((sum, r) => sum + Math.max(0, r.value), 0)
  return (
    <section className="rounded-lg border border-line bg-surface-200 p-4">
      <h3 className="heading">{title}</h3>
      {note && <p className="small text-ink-muted">{note}</p>}
      {rows.length === 0 ? (
        <p className="small py-6 text-center text-ink-muted">Belum ada data pada periode ini.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {rows.map(row => {
            const share = total > 0 ? Math.max(0, row.value) / total : 0
            return (
              <li key={row.key}>
                <div className="flex items-baseline gap-2">
                  {row.icon}
                  <span className="min-w-0 flex-1 truncate">{row.label}</span>
                  <span className="font-mono tabular-nums">{formatRupiah(row.value)}</span>
                  <span className="small w-11 text-right font-mono text-ink-muted tabular-nums">{Math.round(share * 100)}%</span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-surface-100" aria-hidden="true">
                  <div className="h-full rounded-full bg-brand" style={{ width: `${share * 100}%` }} />
                </div>
                {row.detail && <p className="small mt-0.5 text-ink-muted">{row.detail}</p>}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
