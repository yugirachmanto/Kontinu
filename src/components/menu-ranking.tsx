import { formatRupiah } from '@/lib/menu'

export interface RankedMenu {
  name: string
  qty: number
  /** Tanpa nilai rupiah (ringkasan jumlah untuk akun tanpa Lihat Ringkasan Lengkap). */
  value?: number
}

/** Daftar menu berurutan: porsi terjual dan nilainya. */
export function MenuRanking({ title, note, menus }: { title: string; note?: string; menus: readonly RankedMenu[] }) {
  return (
    <section className="rounded-lg border border-line bg-surface-200 p-4">
      <h3 className="heading">{title}</h3>
      {note && <p className="small text-ink-muted">{note}</p>}
      {menus.length === 0 ? (
        <p className="small py-6 text-center text-ink-muted">Belum ada data pada periode ini.</p>
      ) : (
        <ol className="mt-3 divide-y divide-line">
          {menus.map((m, i) => (
            <li key={m.name} className="flex items-baseline gap-3 py-2">
              <span className="w-4 shrink-0 font-mono text-ink-muted tabular-nums">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate">{m.name}</span>
              <span className="shrink-0 text-right">
                <span className="block font-mono tabular-nums">{m.qty.toLocaleString('id-ID')} porsi</span>
                {m.value !== undefined && <span className="small block font-mono text-ink-muted tabular-nums">{formatRupiah(m.value)}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
