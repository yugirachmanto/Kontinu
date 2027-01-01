import { describe, expect, it } from 'vitest'
import { unsentLines, type WaiterOrderItem } from '../../src/lib/waiter-order'

const line = (itemId: string, qty: number, modifierIds: string[] = [], note = '') => ({ key: `${itemId}${note}`, itemId, qty, modifierIds, note })
const item = (menu_item_id: string, qty: number, mods: string[] = [], note: string | null = null): WaiterOrderItem => ({
  menu_item_id,
  qty,
  name: menu_item_id,
  unit_price: 1000,
  note,
  modifiers: mods.map(id => ({ id, group_name: '', name: id, extra_price: 0 })),
})

describe('unsentLines', () => {
  it('kosong bila draf sama dengan yang tercatat', () => {
    expect(unsentLines([line('a', 2, ['y', 'x'], ' pedas ')], [item('a', 2, ['x', 'y'], 'pedas')])).toEqual({ extra: [], fewer: false })
  })

  it('menyisakan item dan jumlah yang ditambahkan sesudah terkirim', () => {
    const r = unsentLines([line('a', 3), line('b', 1)], [item('a', 1)])
    expect(r.extra.map(l => [l.itemId, l.qty])).toEqual([['a', 2], ['b', 1]])
    expect(r.fewer).toBe(false)
  })

  it('pilihan atau catatan berbeda dihitung item lain, dan pengurangan ditandai', () => {
    const r = unsentLines([line('a', 1, ['x'])], [item('a', 1)])
    expect(r.extra).toHaveLength(1)
    expect(r.fewer).toBe(true)
  })
})
