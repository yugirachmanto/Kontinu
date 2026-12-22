import { describe, expect, it } from 'vitest'
import { analyze, hasCosts, type SoldMenu } from '../../src/lib/menu-engineering'

const m = (id: string, qty: number, price: number, cost: number | null, category = 'Makanan'): SoldMenu => ({
  menu_id: id,
  category,
  name: id,
  qty,
  net_value: price * qty,
  cost_total: (cost ?? 0) * qty,
  complete: cost !== null,
})

describe('Menu Engineering: popularitas, margin, kuadran', () => {
  // Kategori 4 menu: ambang popularitas 17,5%.
  const rows = [m('a', 50, 20000, 5000), m('b', 30, 15000, 12000), m('c', 15, 30000, 8000), m('d', 5, 10000, 9000)]
  const cat = analyze(rows)[0]!
  const get = (id: string) => cat.menus.find(x => x.menuId === id)!

  it('ambang popularitas = 70% × pangsa merata', () => {
    expect(cat.popularityThreshold).toBeCloseTo(17.5, 5)
    expect(get('a').popularity).toBe(50)
  })

  it('ambang margin = rata-rata margin ditimbang porsi', () => {
    // (50×15000 + 30×3000 + 15×22000 + 5×1000) / 100
    expect(cat.cmThreshold).toBeCloseTo(11750, 5)
  })

  it('keempat kuadran', () => {
    expect(get('a').quadrant).toBe('star')
    expect(get('b').quadrant).toBe('plowhorse')
    expect(get('c').quadrant).toBe('puzzle')
    expect(get('d').quadrant).toBe('dog')
  })

  it('margin = harga bersih rata-rata − HPP per porsi', () => {
    expect(get('c')).toMatchObject({ netPrice: 30000, cost: 8000, cm: 22000 })
  })
})

describe('Menu Engineering: kategori dan HPP tidak lengkap', () => {
  it('dihitung dalam kategori masing-masing', () => {
    const r = analyze([m('nasi', 90, 20000, 8000), m('mie', 10, 20000, 8000), m('teh', 5, 8000, 1000, 'Minuman'), m('kopi', 5, 18000, 4000, 'Minuman')])
    expect(r.map(c => c.category)).toEqual(['Makanan', 'Minuman'])
    // Minuman: kopi margin lebih tinggi, pangsa sama 50% → keduanya populer.
    expect(r[1]!.menus.find(x => x.menuId === 'kopi')!.quadrant).toBe('star')
    expect(r[1]!.menus.find(x => x.menuId === 'teh')!.quadrant).toBe('plowhorse')
  })

  it('menu tanpa HPP lengkap: popularitas tetap, tanpa kuadran, tidak masuk ambang margin', () => {
    const [c] = analyze([m('a', 10, 20000, 5000), m('b', 10, 10000, null)])
    const b = c!.menus.find(x => x.menuId === 'b')!
    expect(b).toMatchObject({ popularity: 50, cost: null, cm: null, quadrant: null })
    expect(c!.cmThreshold).toBe(15000)
  })

  it('tidak ada HPP sama sekali: tanpa ambang margin dan kuadran', () => {
    const [c] = analyze([m('a', 10, 20000, null)])
    expect(c!.cmThreshold).toBeNull()
    expect(c!.menus[0]!.quadrant).toBeNull()
  })

  it('menu tanpa penjualan diabaikan; daftar kosong aman', () => {
    expect(analyze([])).toEqual([])
    expect(analyze([{ ...m('a', 0, 1, 1), qty: 0 }])).toEqual([])
  })

  it('hasCosts: kartu hanya tampil bila ada menu ber-HPP lengkap', () => {
    expect(hasCosts([m('a', 1, 1, null)])).toBe(false)
    expect(hasCosts([m('a', 1, 1, null), m('b', 1, 1, 0)])).toBe(true)
    expect(hasCosts([])).toBe(false)
  })
})
