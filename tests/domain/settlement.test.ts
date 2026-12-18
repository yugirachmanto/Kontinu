import { describe, expect, it } from 'vitest'
import { canVoidOn, costGapText, dayState, defaultDay, isLatestSettled, queueStatusText, signed } from '../../src/lib/settlement'

const day = (id: string, closed: boolean, reopened = false) => ({
  id,
  closed_at: closed ? '2026-12-08T15:00:00Z' : null,
  reopened_at: reopened ? '2026-12-09T02:00:00Z' : null,
})

describe('keadaan hari', () => {
  it('sama dengan app.day_state', () => {
    expect(dayState(day('a', false))).toBe('open')
    expect(dayState(day('a', true))).toBe('settled')
    expect(dayState(day('a', true, true))).toBe('reopened')
  })

  it('void back office ditolak hanya pada hari yang sudah di-Settlement', () => {
    expect(canVoidOn(day('a', false))).toBe(true)
    expect(canVoidOn(day('a', true))).toBe(false)
    expect(canVoidOn(day('a', true, true))).toBe(true)
  })
})

describe('pilihan hari', () => {
  it('membuka hari tertua yang belum selesai, kalau tidak ada hari terbaru', () => {
    // Urut dari yang terbaru.
    expect(defaultDay([day('d3', false), day('d2', true, true), day('d1', true)])?.id).toBe('d2')
    expect(defaultDay([day('d3', false), day('d2', true)])?.id).toBe('d3')
    expect(defaultDay([day('d2', true), day('d1', true)])?.id).toBe('d2')
    expect(defaultDay([])).toBeUndefined()
  })

  it('Buka Ulang hanya untuk hari terakhir yang sudah di-Settlement', () => {
    const days = [day('d3', false), day('d2', true), day('d1', true)]
    expect(isLatestSettled(days, 'd2')).toBe(true)
    expect(isLatestSettled(days, 'd1')).toBe(false)
    expect(isLatestSettled(days, 'd3')).toBe(false)
  })
})

describe('tampilan', () => {
  it('menjelaskan status antrean perangkat', () => {
    expect(queueStatusText({ status: 'pending', pending: 3 })).toBe('3 kiriman belum terkirim')
    expect(queueStatusText({ status: 'unknown', pending: null })).toMatch(/Belum melapor/)
    expect(queueStatusText({ status: 'ok', pending: 0 })).toBe('Antrean kosong')
  })

  it('memberi tanda pada selisih', () => {
    const rp = (n: number) => `Rp ${n}`
    expect(signed(5000, rp)).toBe('+Rp 5000')
    expect(signed(-2000, rp)).toBe('−Rp 2000')
    expect(signed(0, rp)).toBe('Rp 0')
  })
})

describe('peringatan HPP', () => {
  const item = (name: string) => ({ menu_item_id: name, name, qty: 1, amount: 10000 })

  it('kosong bila semua menu punya HPP', () => {
    expect(costGapText(null)).toBe('')
    expect(costGapText({ lines: 3, lines_without_cost: 0, items: [] })).toBe('')
  })

  it('menyebut nama menu dan sisanya', () => {
    expect(costGapText({ lines: 4, lines_without_cost: 2, items: [item('Es Teh'), item('Nasi Goreng')] })).toBe(
      '2 menu terjual tanpa HPP: Es Teh, Nasi Goreng.',
    )
    expect(costGapText({ lines: 9, lines_without_cost: 3, items: ['A', 'B', 'C'].map(item) }, 2)).toBe(
      '3 menu terjual tanpa HPP: A, B, dan 1 lainnya.',
    )
  })

  it('menyebut alasan bila ada (tahap I2)', () => {
    const items = [{ ...item('Es Teh'), reason: 'no_bom' as const }, { ...item('Matcha'), reason: 'no_price' as const }]
    expect(costGapText({ lines: 4, lines_without_cost: 2, items })).toBe(
      '2 menu terjual tanpa HPP: Es Teh (belum ada BoM), Matcha (ada bahan tanpa harga awal).',
    )
  })
})
