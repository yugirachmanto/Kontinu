import { describe, expect, it } from 'vitest'
import type { Entry } from '../../src/lib/outbox'
import { tableState, type Seating } from '../../src/lib/seating'
import {
  billIds,
  kitchenEntries,
  pendingMerges,
  planMerge,
  planMove,
  sentLines,
  type KitchenMeta,
  type LocalTableOrder,
  type SentLine,
} from '../../src/lib/table-order'
import type { CartLine } from '../../src/lib/sale'

const charges = { tax_bps: 0, tax_included: false, service_bps: 0, service_included: false, service_taxable: false, cash_rounding_step: 0, discount_free_bps: 0 }
const draft = (key: string): CartLine => ({ key, itemId: 'teh', modifierIds: [], qty: 1, note: '' })
const order = (id: string, table: string, drafts: CartLine[] = []): LocalTableOrder => ({
  id,
  table_id: table,
  table_name: table.toUpperCase(),
  opened_at: '2026-12-09T05:00:00Z',
  charges,
  drafts,
  status: 'open',
})
const line: SentLine = { menu_item_id: 'teh', name: 'Es Teh', qty: 1, unit_price: 10000, modifiers: [], note: null }
function kitchen(id: string, status: Entry['status'] = 'sent'): Entry {
  const meta: KitchenMeta = { table_order_id: id, table_name: id, lines: [line], sent_at: '2026-12-09T05:00:00Z', printed: false }
  return { kind: 'kitchen', shift_id: 's', payload: {}, meta, created_at: meta.sent_at, status, attempts: 0 }
}
const now = new Date('2026-12-09T06:00:00Z')

describe('pindah dan gabung meja', () => {
  it('pindah: perintah server hanya bila tagihan sudah dikirim ke dapur (termasuk yang masih di antrean)', () => {
    const a = order('a', 't1')
    const table = { id: 't2', name: 'T2', area_id: 'x' }
    expect(planMove(a, [], table)).toMatchObject({ moved: { table_id: 't2', table_name: 'T2' }, request: null })
    expect(planMove(a, [kitchen('a', 'pending')], table).request).toEqual({ action: 'move', table_order_id: 'a', table_id: 't2' })
    expect(planMove(a, [kitchen('a', 'failed')], table).request).toBeNull()
  })

  it('gabung: tagihan asal ditandai digabung, item belum dikirim ikut pindah, tiket kedua meja jadi satu tagihan', () => {
    const orders = [order('a', 't1', [draft('x')]), order('b', 't2', [draft('y')])]
    const entries = [kitchen('a'), kitchen('b')]
    const plan = planMerge(orders, entries, 'b', 'a', now)!
    expect(plan.swapped).toBe(false)
    expect(plan.request).toEqual({ action: 'merge', from_id: 'b', from_table_id: 't2', into_id: 'a' })
    const [a, b] = plan.orders
    expect(a!.drafts.map(d => d.key)).toEqual(['x', 'y'])
    expect(b).toMatchObject({ status: 'merged', merged_into: 'a', drafts: [], linked: true, closed_at: now.toISOString() })
    expect(billIds(plan.orders, 'a')).toEqual(['a', 'b'])
    expect(sentLines(entries, billIds(plan.orders, 'a'))).toHaveLength(2)
    expect(kitchenEntries(entries, billIds(plan.orders, 'b'))).toHaveLength(1)
  })

  it('gabung: jumlah tamu kedua meja dijumlahkan; salinan lama tanpa pax dianggap 1', () => {
    const plan = planMerge([{ ...order('a', 't1'), pax: 3 }, { ...order('b', 't2'), pax: 2 }], [kitchen('a'), kitchen('b')], 'b', 'a', now)!
    expect(plan.orders[0]!.pax).toBe(5)
    const old = planMerge([order('a', 't1'), { ...order('b', 't2'), pax: 4 }], [kitchen('a'), kitchen('b')], 'b', 'a', now)!
    expect(old.orders[0]!.pax).toBe(5)
  })

  it('gabung: tagihan tujuan belum di server tetapi asal sudah: arah dibalik', () => {
    const plan = planMerge([order('a', 't1'), order('b', 't2')], [kitchen('b')], 'b', 'a', now)!
    expect(plan.swapped).toBe(true)
    expect(plan.into.id).toBe('b')
    expect(plan.request).toMatchObject({ from_id: 'a', into_id: 'b' })
  })

  it('gabung sebelum ada yang dikirim: dikirim ke server setelah tagihan tujuan pertama kali dikirim ke dapur', () => {
    const plan = planMerge([order('a', 't1'), order('b', 't2')], [], 'b', 'a', now)!
    expect(plan.request).toBeNull()
    expect(plan.orders[1]).toMatchObject({ status: 'merged', linked: false })
    expect(pendingMerges(plan.orders, 'a', 'T1')).toEqual([
      { id: 'b', request: { action: 'merge', from_id: 'b', from_table_id: 't2', into_id: 'a' }, meta: { action: 'merge', from_name: 'T2', to_name: 'T1' } },
    ])
  })

  it('meja yang sudah digabung ke meja asal ikut ke meja tujuan', () => {
    const first = planMerge([order('a', 't1'), order('b', 't2'), order('c', 't3')], [kitchen('a'), kitchen('b'), kitchen('c')], 'c', 'b', now)!
    const second = planMerge(first.orders, [kitchen('a'), kitchen('b'), kitchen('c')], 'b', 'a', now)!
    expect(billIds(second.orders, 'a').sort()).toEqual(['a', 'b', 'c'])
    expect(planMerge(second.orders, [], 'b', 'a', now)).toBeNull()
  })

  it('meja yang digabung ke tagihan terbuka di tablet ini dianggap terbuka', () => {
    const seat = { table_id: 't2', status: 'occupied', open_table_order_id: 'a', linked_table_name: 'T1' } as Seating
    expect(tableState(undefined, seat, new Set(['a']), new Set(['a']))).toBe('open')
    expect(tableState(undefined, seat, new Set(), new Set())).toBe('billed')
  })
})
