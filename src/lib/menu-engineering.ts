/**
 * Menu Engineering (tahap I4). Rumus sama dengan blueprint Agranusa; murni, tanpa akses data.
 *  - Popularitas = porsi menu ÷ porsi kategori; ambang = 70% × pangsa merata (kategori 4 menu: 17,5%).
 *  - Margin (CM) = harga bersih per porsi − HPP penuh per porsi; ambang CM = rata-rata CM kategori, ditimbang porsi
 *    (hanya menu yang HPP-nya lengkap).
 *  - Kuadran dihitung dalam kategori. Menu dengan HPP tidak lengkap tampil tanpa kuadran.
 */

export type Quadrant = 'star' | 'plowhorse' | 'puzzle' | 'dog'

export const quadrantInfo: Record<Quadrant, { name: string; hint: string }> = {
  star: { name: 'Star', hint: 'Populer dan margin tinggi: pertahankan.' },
  plowhorse: { name: 'Plowhorse', hint: 'Populer tetapi margin rendah: naikkan harga atau tekan biaya.' },
  puzzle: { name: 'Puzzle', hint: 'Margin tinggi tetapi kurang populer: dorong penjualan.' },
  dog: { name: 'Dog', hint: 'Kurang populer dan margin rendah: tinjau atau ganti.' },
}

/** Satu baris dari fungsi menu_engineering. */
export interface SoldMenu {
  menu_id: string
  category: string
  name: string
  qty: number
  net_value: number
  cost_total: number
  complete: boolean
}

export interface AnalyzedMenu {
  menuId: string
  name: string
  qty: number
  netPrice: number
  cost: number | null
  cm: number | null
  /** Persen dari porsi kategori. */
  popularity: number
  quadrant: Quadrant | null
}

export interface AnalyzedCategory {
  category: string
  qty: number
  menus: AnalyzedMenu[]
  /** Persen: 70% × pangsa merata. */
  popularityThreshold: number
  /** Rupiah; null bila tidak ada menu ber-HPP lengkap. */
  cmThreshold: number | null
}

export const POPULARITY_FACTOR = 0.7

export function analyze(rows: readonly SoldMenu[]): AnalyzedCategory[] {
  const byCategory = new Map<string, SoldMenu[]>()
  for (const r of rows) if (r.qty > 0) byCategory.set(r.category, [...(byCategory.get(r.category) ?? []), r])

  return [...byCategory.entries()]
    .map(([category, list]) => {
      const qty = list.reduce((n, m) => n + m.qty, 0)
      const base = list.map(m => {
        const netPrice = Math.round(m.net_value / m.qty)
        const cost = m.complete ? Math.round(m.cost_total / m.qty) : null
        return {
          menuId: m.menu_id,
          name: m.name,
          qty: m.qty,
          netPrice,
          cost,
          cm: cost === null ? null : netPrice - cost,
          popularity: (m.qty / qty) * 100,
        }
      })
      const popularityThreshold = POPULARITY_FACTOR * (100 / list.length)
      const withCm = base.filter(m => m.cm !== null)
      const weight = withCm.reduce((n, m) => n + m.qty, 0)
      const cmThreshold = weight > 0 ? withCm.reduce((n, m) => n + (m.cm as number) * m.qty, 0) / weight : null
      const menus: AnalyzedMenu[] = base
        .map(m => {
          let quadrant: Quadrant | null = null
          if (m.cm !== null && cmThreshold !== null) {
            const popular = m.popularity >= popularityThreshold
            const high = m.cm >= cmThreshold
            quadrant = popular ? (high ? 'star' : 'plowhorse') : high ? 'puzzle' : 'dog'
          }
          return { ...m, quadrant }
        })
        .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'id'))
      return { category, qty, menus, popularityThreshold, cmThreshold }
    })
    .sort((a, b) => b.qty - a.qty || a.category.localeCompare(b.category, 'id'))
}

/** Kartu tampil bila ada minimal satu menu ber-HPP lengkap (outlet punya HPP). */
export function hasCosts(rows: readonly SoldMenu[]): boolean {
  return rows.some(r => r.complete && r.qty > 0)
}
