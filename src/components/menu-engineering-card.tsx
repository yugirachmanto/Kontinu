import { formatRupiah } from '@/lib/menu'
import { analyze, quadrantInfo, type Quadrant, type SoldMenu } from '@/lib/menu-engineering'

const tagClass: Record<Quadrant, string> = { star: 'tag tag-ok', plowhorse: 'tag tag-warn', puzzle: 'tag', dog: 'tag' }

const percent = (n: number) => `${n.toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`

/** Menu Engineering satu outlet: kelompok Star, Plowhorse, Puzzle, dan Dog dalam tiap kategori (tahap I4). */
export function MenuEngineeringCard({ rows, periodLabel }: { rows: readonly SoldMenu[]; periodLabel: string }) {
  const categories = analyze(rows)
  return (
    <section className="space-y-3 rounded-lg border border-line bg-surface-200 p-4">
      <div>
        <h3 className="heading">Menu Engineering</h3>
        <p className="small text-ink-muted">
          {periodLabel}. Menu dibandingkan dalam kategorinya. Margin = harga bersih sesudah diskon dikurangi HPP penuh per porsi.
        </p>
      </div>
      <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
        {(Object.keys(quadrantInfo) as Quadrant[]).map(q => (
          <li key={q} className="small flex items-baseline gap-2">
            <span className={tagClass[q]}>{quadrantInfo[q].name}</span>
            <span className="text-ink-muted">{quadrantInfo[q].hint}</span>
          </li>
        ))}
      </ul>
      {categories.map(c => (
        <div key={c.category} className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <h4 className="font-semibold">{c.category}</h4>
            <p className="small text-ink-muted">
              Populer mulai {percent(c.popularityThreshold)} dari porsi kategori
              {c.cmThreshold !== null && <> · Margin tinggi mulai {formatRupiah(Math.round(c.cmThreshold))}</>}
            </p>
          </div>
          <div className="overflow-x-auto rounded-md border border-line">
            <table className="data-table w-full">
              <thead>
                <tr>
                  <th>Menu</th>
                  <th className="text-right">Porsi</th>
                  <th className="text-right">Popularitas</th>
                  <th className="text-right">Harga Bersih</th>
                  <th className="text-right">HPP</th>
                  <th className="text-right">Margin</th>
                  <th>Kelompok</th>
                </tr>
              </thead>
              <tbody>
                {c.menus.map(m => (
                  <tr key={m.menuId}>
                    <td>{m.name}</td>
                    <td className="text-right font-mono tabular-nums">{m.qty.toLocaleString('id-ID')}</td>
                    <td className="text-right font-mono tabular-nums">{percent(m.popularity)}</td>
                    <td className="text-right font-mono tabular-nums">{formatRupiah(m.netPrice)}</td>
                    <td className="text-right font-mono tabular-nums">{m.cost === null ? '—' : formatRupiah(m.cost)}</td>
                    <td className="text-right font-mono tabular-nums">{m.cm === null ? '—' : formatRupiah(m.cm)}</td>
                    <td>
                      {m.quadrant ? (
                        <span className={tagClass[m.quadrant]}>{quadrantInfo[m.quadrant].name}</span>
                      ) : (
                        <span className="tag" title="HPP belum lengkap: periksa BoM dan harga bahan menu ini.">
                          Belum Bisa Dihitung
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </section>
  )
}
