import { describe, expect, it } from 'vitest'
import type { SellItem } from '../../src/lib/sale'
import { kitchenItems } from '../../src/lib/table-order'
import {
  newArrivals,
  waiterLines,
  waiterMenu,
  waiterProblem,
  waiterRequest,
  waiterStage,
  waiterSubtotal,
  type WaiterDraft,
  type WaiterOrderItem,
} from '../../src/lib/waiter-order'

const kopi: SellItem = {
  id: 'kopi',
  category_id: 'c1',
  name: 'Kopi',
  price: 15000,
  groups: [{ id: 'g1', name: 'Gula', min_select: 0, max_select: 1, modifiers: [{ id: 'aren', name: 'Gula Aren', extra_price: 3000 }] }],
}
const teh: SellItem = { id: 'teh', category_id: 'c1', name: 'Es Teh', price: 10000, groups: [] }
const menu = new Map([kopi, teh].map(i => [i.id, i]))

const items: WaiterOrderItem[] = [
  { menu_item_id: 'kopi', name: 'Kopi', qty: 2, unit_price: 15000, modifiers: [{ id: 'aren', group_name: 'Gula', name: 'Gula Aren', extra_price: 3000 }], note: 'panas' },
  { menu_item_id: 'teh', name: 'Es Teh', qty: 1, unit_price: 10000, modifiers: [], note: null },
  { menu_item_id: 'teh', name: 'Es Teh', qty: 2, unit_price: 10000, modifiers: [], note: null },
]

describe('pesanan pelayan', () => {
  it('permintaan kirim memuat meja, jumlah tamu, dan isi tanpa harga', () => {
    const draft: WaiterDraft = {
      id: 'w1',
      table_id: 't1',
      table_name: 'T1',
      pax: 3,
      lines: [{ key: 'k', itemId: 'kopi', modifierIds: ['aren'], qty: 2, note: '' }],
      updated_at: '2026-12-15T10:00:00Z',
    }
    expect(waiterRequest(draft, 'o1')).toEqual({
      id: 'w1',
      outlet_id: 'o1',
      table_id: 't1',
      pax: 3,
      items: [{ menu_item_id: 'kopi', qty: 2, modifiers: ['aren'], note: null }],
    })
  })

  it('isi pesanan jadi baris keranjang; baris sama digabung', () => {
    const lines = waiterLines(items)
    expect(lines.map(l => [l.itemId, l.qty, l.note])).toEqual([
      ['kopi', 2, 'panas'],
      ['teh', 3, ''],
    ])
    // Dikirim ke dapur dengan harga menu di tablet.
    const { payload } = kitchenItems(lines, menu)
    expect(payload[0]).toMatchObject({ menu_item_id: 'kopi', qty: 2, modifiers: ['aren'], unit_price: 15000, note: 'panas' })
  })

  it('menu atau pilihan yang tidak dikenal tablet harus dibereskan dulu', () => {
    expect(waiterProblem(items, menu)).toBe('')
    expect(waiterProblem(items, new Map([['teh', teh]]))).toMatch(/Kopi tidak dijual di tablet ini/)
    const noAren = new Map([
      ['kopi', { ...kopi, groups: [] }],
      ['teh', teh],
    ])
    expect(waiterProblem(items, noAren)).toMatch(/Pilihan Gula Aren untuk Kopi tidak dikenal/)
  })

  it('subtotal harga menu termasuk pilihan tambahan', () => {
    expect(waiterSubtotal(items)).toBe(2 * 18000 + 3 * 10000)
  })

  it('status di HP pelayan', () => {
    expect(waiterStage({ status: 'waiting', printed_at: null })).toBe('waiting')
    expect(waiterStage({ status: 'accepted', printed_at: null })).toBe('accepted')
    expect(waiterStage({ status: 'accepted', printed_at: '2026-12-15T10:00:00Z' })).toBe('printed')
    expect(waiterStage({ status: 'rejected', printed_at: null })).toBe('rejected')
  })

  it('bunyi hanya untuk pesanan yang belum pernah terlihat', () => {
    expect(newArrivals(new Set(['a']), [{ id: 'a' }, { id: 'b' }])).toEqual([{ id: 'b' }])
  })

  it('menu pelayan mengikuti aturan tablet: kategori aktif, tidak dimatikan di outlet, harga outlet', () => {
    const m = waiterMenu({
      categories: [{ id: 'c1', name: 'Minuman' }, { id: 'c2', name: 'Kosong' }],
      items: [
        { id: 'kopi', category_id: 'c1', name: 'Kopi', price: 15000 },
        { id: 'teh', category_id: 'c1', name: 'Es Teh', price: 10000 },
        { id: 'jus', category_id: 'c1', name: 'Jus', price: 20000 },
        { id: 'lama', category_id: 'c9', name: 'Lama', price: 5000 },
      ],
      outletItems: [
        { menu_item_id: 'teh', price: 12000, available: true },
        { menu_item_id: 'jus', price: null, available: false },
      ],
      groups: [{ id: 'g1', name: 'Gula', min_select: 0, max_select: 1 }],
      modifiers: [{ id: 'aren', group_id: 'g1', name: 'Gula Aren', extra_price: 3000 }],
      links: [{ menu_item_id: 'kopi', group_id: 'g1' }],
    })
    expect(m.categories).toEqual([{ id: 'c1', name: 'Minuman' }])
    expect(m.items.map(i => [i.id, i.price, i.groups.length])).toEqual([
      ['kopi', 15000, 1],
      ['teh', 12000, 0],
    ])
  })
})
