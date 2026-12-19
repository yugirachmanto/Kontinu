import { describe, expect, it } from 'vitest'
import { directCost, formatPercent, formatQty, menuKindLabel, parsePercent, parseQty, withIndirect, type BomLine } from '../../src/lib/bom'

describe('biaya bahan langsung', () => {
  const prices: Record<string, number> = { kopi: 250, susu: 18, gula: 15 }
  const item = (id: string) => prices[id] ?? null
  const menu = (id: string) => (id === 'latte' ? 7350 : null)

  it('takaran x harga per satuan stok', () => {
    const lines: BomLine[] = [
      { action: 'add', item_id: 'kopi', qty: 18 },
      { action: 'add', item_id: 'susu', qty: 150 },
      { action: 'add', item_id: 'gula', qty: 10 },
    ]
    expect(directCost(lines, item, menu)).toBe(7350)
  })

  it('Paket memakai biaya menu komponen', () => {
    expect(
      directCost(
        [
          { action: 'add', component_menu_id: 'latte', qty: 2 },
          { action: 'add', item_id: 'gula', qty: 1 },
        ],
        item,
        menu,
      ),
    ).toBe(14715)
  })

  it('kosong bila ada bahan tanpa harga atau komponen tanpa biaya', () => {
    expect(directCost([{ action: 'add', item_id: 'matcha', qty: 5 }], item, menu)).toBeNull()
    expect(directCost([{ action: 'add', component_menu_id: 'teh', qty: 1 }], item, menu)).toBeNull()
  })

  it('baris ganti bahan tidak dihitung', () => {
    expect(directCost([{ action: 'swap', from_item_id: 'susu', item_id: 'oat', ratio: 1 }], item, menu)).toBe(0)
  })
})

describe('biaya tidak langsung dan angka', () => {
  it('HPP = langsung + persen, dibulatkan', () => {
    expect(withIndirect(7350, 1000)).toBe(8085)
    expect(withIndirect(15150, 1000)).toBe(16665)
    expect(withIndirect(1000, 0)).toBe(1000)
  })

  it('persen', () => {
    expect(formatPercent(1000)).toBe('10%')
    expect(formatPercent(1250)).toBe('12,5%')
    expect(parsePercent('12,5')).toBe(1250)
    expect(parsePercent('0')).toBe(0)
    expect(parsePercent('10%')).toBe(1000)
    expect(parsePercent('101')).toBeNull()
    expect(parsePercent('')).toBeNull()
    expect(parsePercent('abc')).toBeNull()
  })

  it('takaran', () => {
    expect(parseQty('18')).toBe(18)
    expect(parseQty('2,5')).toBe(2.5)
    expect(parseQty('1.000')).toBe(1000)
    expect(parseQty('0')).toBeNull()
    expect(parseQty('0', { allowZero: true })).toBe(0)
    expect(parseQty('-1')).toBeNull()
    expect(parseQty('')).toBeNull()
    expect(formatQty(1500)).toBe('1.500')
    expect(formatQty(2.5)).toBe('2,5')
  })

  it('label jenis menu', () => {
    expect(menuKindLabel('ready')).toBe('Siap Jual (RTD)')
    expect(menuKindLabel(null)).toBe('Belum Dipilih')
  })
})
