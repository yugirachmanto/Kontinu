import { describe, expect, it } from 'vitest'
import { orderTag, seatProblem, tableState, type Seating } from '../../src/lib/seating'
import type { LocalTableOrder } from '../../src/lib/table-order'

const seat = (extra: Partial<Seating> = {}): Seating => ({
  seating_id: 's', table_id: 't', table_name: 'T1', status: 'occupied', seated_at: '2026-12-09T05:00:00Z',
  left_at: null, open_table_order_id: null, orders: [], ...extra,
})
const local = { id: 'o1' } as LocalTableOrder

describe('status meja', () => {
  it('pesanan meja di tablet ini lebih dulu', () => {
    expect(tableState(local, seat(), new Set(['o1']))).toBe('open')
  })
  it('tanpa tempat duduk: kosong', () => {
    expect(tableState(undefined, undefined, new Set())).toBe('free')
  })
  it('perlu dibersihkan', () => {
    expect(tableState(undefined, seat({ status: 'cleaning' }), new Set())).toBe('cleaning')
  })
  it('tagihan terbuka di perangkat lain, kecuali sudah dibayar di tablet ini', () => {
    expect(tableState(undefined, seat({ open_table_order_id: 'x' }), new Set())).toBe('billed')
    expect(tableState(undefined, seat({ open_table_order_id: 'x' }), new Set(['x']))).toBe('occupied')
  })
  it('terisi, sudah bayar', () => {
    expect(tableState(undefined, seat(), new Set())).toBe('occupied')
  })
})

describe('penanda dan hasil pilih meja', () => {
  it('antrean dan nama, atau nomor struk', () => {
    expect(orderTag({ bill_number: 'B-1', queue_number: 7, customer_label: 'Budi' })).toBe('Antrean 7 · Budi')
    expect(orderTag({ bill_number: 'B-1', queue_number: null, customer_label: null })).toBe('B-1')
  })
  it('berhasil tanpa pesan; gagal masuk Belum Dapat Meja', () => {
    expect(seatProblem('seated', 'T1')).toBeNull()
    expect(seatProblem('joined', 'T1')).toBeNull()
    expect(seatProblem('occupied', 'T1')).toMatch(/Belum Dapat Meja/)
  })
})
