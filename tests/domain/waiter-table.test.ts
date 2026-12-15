import { describe, expect, it } from 'vitest'
import { tableState, type Seating } from '../../src/lib/seating'
import type { DiningTable, LocalTableOrder, TableCharges } from '../../src/lib/table-order'
import {
  actionNotice,
  actionTitle,
  billOfTable,
  billTotals,
  boardSeats,
  deviceTables,
  paxByTable,
  planTableAction,
  type ActionContext,
  type TableAction,
} from '../../src/lib/waiter-table'

const charges: TableCharges = {
  tax_bps: 1000,
  tax_included: false,
  service_bps: 500,
  service_included: false,
  service_taxable: true,
  cash_rounding_step: 1,
  discount_free_bps: 0,
}
const tables: DiningTable[] = ['A1', 'A2', 'A3', 'A4'].map(name => ({ id: name.toLowerCase(), name, area_id: 'x' }))
const order = (id: string, table: string, extra: Partial<LocalTableOrder> = {}): LocalTableOrder => ({
  id,
  table_id: table,
  table_name: table.toUpperCase(),
  opened_at: '2026-12-15T10:00:00Z',
  charges,
  drafts: [],
  status: 'open',
  pax: 2,
  ...extra,
})
const action = (extra: Partial<TableAction>): TableAction => ({
  id: 'x1',
  kind: 'seat',
  table_id: 'a1',
  table_name: 'A1',
  to_table_id: null,
  to_table_name: null,
  pax: 3,
  created_at: '2026-12-15T10:00:00Z',
  status: 'waiting',
  decided_at: null,
  reject_reason: null,
  waiter_name: 'Sinta',
  ...extra,
})

function context(orders: LocalTableOrder[], extra: Partial<ActionContext> = {}, seatList: Seating[] = []): ActionContext {
  const seats = new Map(seatList.map(s => [s.table_id, s]))
  const open = new Map(orders.filter(o => o.status === 'open').map(o => [o.table_id, o]))
  const ids = new Set(orders.map(o => o.id))
  const openIds = new Set([...open.values()].map(o => o.id))
  return {
    tables,
    orders,
    seats,
    stateOf: t => tableState(open.get(t.id), seats.get(t.id), ids, openIds),
    activeIds: [],
    paying: false,
    queueBusy: false,
    dineIn: true,
    ...extra,
  }
}
const seat = (table: string, extra: Partial<Seating> = {}): Seating => ({
  seating_id: `s-${table}`,
  table_id: table,
  table_name: table.toUpperCase(),
  status: 'occupied',
  seated_at: '2026-12-15T10:00:00Z',
  left_at: null,
  open_table_order_id: null,
  orders: [],
  ...extra,
})

describe('laporan meja dari tablet', () => {
  it('meja terbuka dengan pax, meja gabungan menunjuk tagihan utamanya; yang lunas tidak dilaporkan', () => {
    const list = deviceTables([
      order('o1', 'a1', { pax: 4 }),
      order('o2', 'a2', { status: 'merged', merged_into: 'o1' }),
      order('o3', 'a3', { status: 'paid' }),
      order('o4', 'a4', { status: 'merged', merged_into: 'o3' }),
      order('o5', 'a4', { pax: undefined }),
    ])
    expect(list).toEqual([
      { table_order_id: 'o1', table_id: 'a1', pax: 4, opened_at: '2026-12-15T10:00:00Z', merged_into: null },
      { table_order_id: 'o2', table_id: 'a2', pax: null, opened_at: '2026-12-15T10:00:00Z', merged_into: 'o1' },
      { table_order_id: 'o5', table_id: 'a4', pax: 1, opened_at: '2026-12-15T10:00:00Z', merged_into: null },
    ])
  })

  it('tagihan sebuah meja: miliknya, meja utama gabungan di tablet, atau menurut server', () => {
    const orders = [order('o1', 'a1'), order('o2', 'a2', { status: 'merged', merged_into: 'o1' }), order('o9', 'a4')]
    const seats = new Map([['a3', seat('a3', { open_table_order_id: 'o9' })]])
    expect(billOfTable(orders, seats, 'a1')?.id).toBe('o1')
    expect(billOfTable(orders, seats, 'a2')?.id).toBe('o1')
    expect(billOfTable(orders, seats, 'a3')?.id).toBe('o9')
    expect(billOfTable(orders, new Map(), 'a3')).toBeUndefined()
  })
})

describe('keputusan tablet untuk permintaan pelayan', () => {
  it('dudukkan tamu: hanya meja kosong; Perlu Dibersihkan dan meja terisi ditolak', () => {
    expect(planTableAction(action({}), context([]))).toMatchObject({ ok: true, kind: 'seat', pax: 3, table: { id: 'a1' } })
    expect(planTableAction(action({}), context([order('o1', 'a1')]))).toEqual({ ok: false, reason: 'Meja A1 sudah terisi.' })
    expect(planTableAction(action({}), context([], {}, [seat('a1', { status: 'cleaning' })]))).toMatchObject({ ok: false, reason: expect.stringMatching(/belum ditandai siap/) })
    expect(planTableAction(action({}), context([], {}, [seat('a1')]))).toMatchObject({ ok: false, reason: 'Meja A1 sudah terisi.' })
    expect(planTableAction(action({}), context([], { dineIn: false }))).toMatchObject({ ok: false })
  })

  it('antrean tablet belum terkirim atau meja tidak dikenal: ditolak', () => {
    expect(planTableAction(action({}), context([], { queueBusy: true }))).toMatchObject({ ok: false, reason: expect.stringMatching(/Antrean tablet/) })
    expect(planTableAction(action({ table_id: 'zz', table_name: 'Z9' }), context([]))).toMatchObject({ ok: false, reason: expect.stringMatching(/Meja Z9 tidak ada/) })
  })

  it('ubah pax: tagihan meja itu atau meja utamanya; ditolak bila sedang dibayar', () => {
    const orders = [order('o1', 'a1'), order('o2', 'a2', { status: 'merged', merged_into: 'o1' })]
    expect(planTableAction(action({ kind: 'pax', table_id: 'a2', pax: 7 }), context(orders))).toMatchObject({ ok: true, kind: 'pax', pax: 7, order: { id: 'o1' } })
    expect(planTableAction(action({ kind: 'pax', table_id: 'a3' }), context(orders))).toMatchObject({ ok: false, reason: expect.stringMatching(/tidak terbuka/) })
    expect(planTableAction(action({ kind: 'pax' }), context(orders, { activeIds: ['o1'], paying: true }))).toMatchObject({
      ok: false,
      reason: 'Meja A1 sedang dibayar di kasir.',
    })
    // Dibuka di layar kasir tetapi belum di layar Bayar: tetap diterapkan.
    expect(planTableAction(action({ kind: 'pax' }), context(orders, { activeIds: ['o1'] }))).toMatchObject({ ok: true })
  })

  it('pindah: ke meja kosong atau Perlu Dibersihkan; meja bertagihan diarahkan ke Gabung; meja gabungan dipindah dari meja utama', () => {
    const orders = [order('o1', 'a1'), order('o2', 'a2', { status: 'merged', merged_into: 'o1' }), order('o3', 'a3')]
    const move = (from: string, to: string) => action({ kind: 'move', table_id: from, table_name: from.toUpperCase(), to_table_id: to, to_table_name: to.toUpperCase(), pax: null })
    expect(planTableAction(move('a1', 'a4'), context(orders))).toMatchObject({ ok: true, kind: 'move', order: { id: 'o1' }, to: { id: 'a4' } })
    expect(planTableAction(move('a1', 'a4'), context(orders, {}, [seat('a4', { status: 'cleaning' })]))).toMatchObject({ ok: true })
    expect(planTableAction(move('a1', 'a4'), context(orders, {}, [seat('a4')]))).toMatchObject({ ok: false, reason: expect.stringMatching(/masih terisi/) })
    expect(planTableAction(move('a1', 'a3'), context(orders))).toMatchObject({ ok: false, reason: expect.stringMatching(/Pakai Gabung Meja/) })
    expect(planTableAction(move('a2', 'a4'), context(orders))).toMatchObject({ ok: false, reason: expect.stringMatching(/Pindahkan dari Meja A1/) })
  })

  it('gabung: ke meja bertagihan; tagihan yang sama, tanpa tagihan, atau sedang dibuka di layar kasir ditolak', () => {
    const orders = [order('o1', 'a1'), order('o2', 'a2', { status: 'merged', merged_into: 'o1' }), order('o3', 'a3')]
    const merge = (from: string, to: string) => action({ kind: 'merge', table_id: from, table_name: from.toUpperCase(), to_table_id: to, to_table_name: to.toUpperCase(), pax: null })
    expect(planTableAction(merge('a3', 'a2'), context(orders))).toMatchObject({ ok: true, kind: 'merge', from: { id: 'o3' }, into: { id: 'o1' } })
    expect(planTableAction(merge('a1', 'a2'), context(orders))).toMatchObject({ ok: false, reason: expect.stringMatching(/sudah satu tagihan/) })
    expect(planTableAction(merge('a3', 'a4'), context(orders))).toMatchObject({ ok: false, reason: expect.stringMatching(/Pakai Pindah Meja/) })
    expect(planTableAction(merge('a3', 'a1'), context(orders, { activeIds: ['o1'] }))).toMatchObject({ ok: false, reason: expect.stringMatching(/sedang dibuka di kasir/) })
  })
})

describe('HP pelayan', () => {
  it('papan meja: meja yang hanya terbuka di tablet tampil Belum Bayar; meja gabungan menyebut meja utamanya; pax per meja', () => {
    const cashier = [
      { table_id: 'a1', table_order_id: 'o1', pax: 4, opened_at: '2026-12-15T10:00:00Z', merged_into_table_id: null },
      { table_id: 'a2', table_order_id: 'o2', pax: null, opened_at: '2026-12-15T10:05:00Z', merged_into_table_id: 'a1' },
    ]
    const seats = boardSeats(new Map([['a2', seat('a2', { open_table_order_id: 'o1' })]]), cashier, tables)
    expect(tableState(undefined, seats.get('a1'), new Set())).toBe('billed')
    expect(seats.get('a1')).toMatchObject({ open_table_order_id: 'o1', seated_at: '2026-12-15T10:00:00Z', linked_table_name: null })
    expect(seats.get('a2')).toMatchObject({ seating_id: 's-a2', linked_table_name: 'A1' })
    expect(paxByTable(cashier)).toEqual(new Map([['a1', 4], ['a2', 4]]))
  })

  it('tagihan sementara: item terkirim dengan service dan pajak; kosong bila belum ada kiriman', () => {
    const line = (qty: number) => ({ menu_item_id: 'teh', name: 'Es Teh', qty, unit_price: 10000, modifiers: [], note: null })
    const r = billTotals({ table_order_id: 'o1', charges, lines: [line(2), line(1)] })
    expect(r?.cart).toHaveLength(1)
    expect(r?.totals).toMatchObject({ gross: 30000, service: 1500, tax: 3150, total: 34650 })
    expect(billTotals({ table_order_id: null, lines: [] })).toBeNull()
  })

  it('judul permintaan dan pemberitahuan kasir', () => {
    expect(actionTitle(action({ kind: 'move', to_table_name: 'A3' }))).toBe('Pindah Meja A1 ke Meja A3')
    expect(actionTitle(action({}))).toBe('Dudukkan 3 tamu di Meja A1')
    expect(actionNotice(action({ kind: 'merge', to_table_name: 'A3' }))).toBe('Sinta menggabungkan tagihan Meja A1 ke Meja A3.')
    expect(actionNotice(action({ kind: 'pax', pax: 5, waiter_name: undefined }))).toBe('Pelayan mengubah jumlah tamu Meja A1 menjadi 5.')
  })
})
