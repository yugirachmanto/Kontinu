import { describe, expect, it } from 'vitest'
import { countUnits, toStockQty } from '../../src/lib/stock'

const names = new Map([
  ['krg', 'KARUNG'],
  ['pak', 'PAK'],
])

describe('satuan hitung opname', () => {
  it('memakai isi yang berlaku pada tanggal itu, dari yang terbesar', () => {
    const rows = [
      { item_id: 'beras', uom_id: 'krg', factor: '50000', valid_from: '2027-03-01' },
      { item_id: 'beras', uom_id: 'krg', factor: '25000', valid_from: '2027-01-01' },
      { item_id: 'beras', uom_id: 'pak', factor: '5000', valid_from: '2026-12-01' },
    ]
    expect(countUnits(rows, names, '2027-01-02').get('beras')).toEqual([
      { name: 'KARUNG', factor: 25000 },
      { name: 'PAK', factor: 5000 },
    ])
    expect(countUnits(rows, names, '2027-03-01').get('beras')![0]).toEqual({ name: 'KARUNG', factor: 50000 })
  })

  it('mengonversi ke satuan stok tanpa sisa pecahan biner', () => {
    expect(toStockQty(2.5, 25000)).toBe(62500)
    expect(toStockQty(0.1, 0.3)).toBe(0.03)
  })
})
