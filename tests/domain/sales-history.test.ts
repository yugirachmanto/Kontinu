import { describe, expect, it } from 'vitest'
import { formatRate, orderLabel, paymentLabel, received, summarize, toSaleBill } from '../../src/lib/sales-history'

const raw = (over: Record<string, unknown> = {}, order: Record<string, unknown> = {}) => ({
  id: 'b1',
  number: 'U1-K1-261207-0001',
  paid_at: '2026-12-07T05:00:00Z',
  gross: 41000,
  net: 41000,
  service: 0,
  tax: 0,
  total: 41000,
  cash_rounding: 0,
  payments: [{ kind: 'cash', method_name: 'Tunai', amount: 41000, tendered: 50000, change: 9000 }],
  orders: {
    order_type: 'dine_in',
    queue_number: null,
    channel_order_ref: null,
    shift_id: 's1',
    tax_bps: 0,
    tax_included: false,
    service_bps: 0,
    service_included: false,
    sales_channels: null,
    order_items: [
      { line_no: 2, name: 'Kopi', qty: 1, unit_price: 15000, modifiers_price: 0, line_total: 15000, note: null, order_item_modifiers: [] },
      {
        line_no: 1, name: 'Es Teh', qty: 2, unit_price: 10000, modifiers_price: 3000, line_total: 26000, note: 'Es sedikit',
        order_item_modifiers: [{ group_name: 'Topping', name: 'Boba', extra_price: 3000 }],
      },
    ],
    ...order,
  },
  ...over,
})

describe('riwayat penjualan', () => {
  it('baris PostgREST menjadi bentuk datar, item urut nomor baris', () => {
    const bill = toSaleBill(raw())
    expect(bill.items.map(i => i.name)).toEqual(['Es Teh', 'Kopi'])
    expect(bill.items[0]!.modifiers).toEqual([{ group_name: 'Topping', name: 'Boba', extra_price: 3000 }])
    expect(bill.shift_id).toBe('s1')
    expect(bill.offline).toBe(false)
    expect(toSaleBill(raw({}, { offline: true, price_mismatch: true }))).toMatchObject({ offline: true, price_mismatch: true })
    expect(orderLabel(bill)).toBe('Makan di Tempat')
    expect(paymentLabel(bill)).toBe('Tunai')
  })

  it('pesanan online memakai nama kanal', () => {
    const bill = toSaleBill(raw({}, { order_type: 'online', sales_channels: { name: 'GoFood' }, channel_order_ref: 'GF-1' }))
    expect(orderLabel(bill)).toBe('GoFood')
  })

  it('ringkasan: diterima = total + pembulatan, per metode bayar', () => {
    const a = toSaleBill(raw({ total: 30700, cash_rounding: -200, payments: [
      { kind: 'qris', method_name: 'QRIS', amount: 10300, tendered: null, change: null },
      { kind: 'cash', method_name: 'Tunai', amount: 20200, tendered: 50000, change: 29800 },
    ] }))
    const b = toSaleBill(raw())
    expect(received(a)).toBe(30500)
    expect(paymentLabel(a)).toBe('QRIS + Tunai')
    expect(summarize([a, b])).toEqual({
      count: 2,
      total: 71700,
      rounding: -200,
      received: 71500,
      byMethod: [
        { name: 'Tunai', kind: 'cash', amount: 61200 },
        { name: 'QRIS', kind: 'qris', amount: 10300 },
      ],
    })
    expect(summarize([])).toMatchObject({ count: 0, received: 0, byMethod: [] })
  })

  it('tarif basis poin', () => {
    expect(formatRate(1000)).toBe('10%')
    expect(formatRate(1050)).toBe('10,5%')
  })
})
