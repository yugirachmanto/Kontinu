import { describe, expect, it } from 'vitest'
import {
  adjustmentLabel,
  approvalLabel,
  formatRate,
  hasCompliment,
  hasDiscount,
  orderLabel,
  paymentLabel,
  received,
  refundedOf,
  sourceFromBill,
  summarize,
  toSaleBill,
  voidApprovalLabel,
} from '../../src/lib/sales-history'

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

  it('diskon dan compliment dipasangkan ke barisnya', () => {
    const adj = (over: Record<string, unknown>) => ({
      order_item_id: null, kind: 'discount', mode: 'percent', value: 1000, amount: 1000, compliment_type_name: null,
      reason: 'Promo', approval: 'limit', approved_by_name: null, approval_valid: true, ...over,
    })
    const bill = toSaleBill(raw({ discount: 3000 }, {
      order_discount: 2000,
      approval_issue: true,
      order_items: [
        { id: 'i1', line_no: 1, name: 'Kopi', qty: 1, unit_price: 15000, modifiers_price: 0, line_total: 15000, discount: 0, compliment: true, note: null, order_item_modifiers: [] },
        { id: 'i2', line_no: 2, name: 'Teh', qty: 1, unit_price: 10000, modifiers_price: 0, line_total: 10000, discount: 1000, compliment: false, note: null, order_item_modifiers: [] },
      ],
      sale_adjustments: [
        adj({ order_item_id: 'i1', kind: 'compliment', mode: null, value: null, amount: 15000, compliment_type_name: 'Officer Compliment', approval: 'pin', approved_by_name: 'Rina' }),
        adj({ order_item_id: 'i2' }),
        adj({ mode: 'amount', value: 2000, amount: 2000, approval: 'own', approval_valid: false }),
      ],
    }))
    expect(bill).toMatchObject({ discount: 3000, order_discount: 2000, approval_issue: true })
    expect(hasDiscount(bill) && hasCompliment(bill)).toBe(true)
    expect(adjustmentLabel(bill.items[0]!.adjustment!)).toBe('Officer Compliment')
    expect(approvalLabel(bill.items[0]!.adjustment!)).toBe('PIN Rina')
    expect(adjustmentLabel(bill.items[1]!.adjustment!)).toBe('Diskon 10%')
    expect(approvalLabel(bill.items[1]!.adjustment!)).toBe('Dalam batas outlet')
    expect(adjustmentLabel(bill.order_adjustment!)).toBe('Diskon Rp2.000')
    expect(bill.order_adjustment!.approval_valid).toBe(false)
    const plain = toSaleBill(raw())
    expect([hasDiscount(plain), hasCompliment(plain), plain.order_adjustment]).toEqual([false, false, null])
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
      refunded: 0,
      net: 71500,
      byMethod: [
        { name: 'Tunai', kind: 'cash', amount: 61200 },
        { name: 'QRIS', kind: 'qris', amount: 10300 },
      ],
    })
    expect(summarize([])).toMatchObject({ count: 0, received: 0, byMethod: [] })
  })

  it('void: sisa item, pengembalian, ringkasan bersih, dan bahan void berikutnya', () => {
    const bill = toSaleBill(raw({
      order_id: 'o1',
      void_status: 'partial',
      payments: [{ method_id: 'm-cash', kind: 'cash', method_name: 'Tunai', amount: 41000, tendered: 50000, change: 9000 }],
      voids: [{
        id: 'v1', kind: 'partial', reason: 'wrong_input', note: null, source: 'device', approval: 'pin', approved_by_name: 'Rina',
        approval_valid: true, made: false, voided_at: '2026-12-07T05:10:00Z', offline: false, after_settlement: false,
        before_total: 41000, after_total: 26000, refund: 15000, refund_rounding: 0,
        refunds: [{ method_id: 'm-cash', kind: 'cash', method_name: 'Tunai', amount: 15000, shift_id: 's1' }],
        void_lines: [{ order_item_id: 'i2', qty: 1, amount: 15000 }],
      }],
    }, {
      cash_rounding_step: 100,
      order_items: [
        { id: 'i1', line_no: 1, name: 'Es Teh', qty: 2, voided_qty: 0, unit_price: 10000, modifiers_price: 3000, line_total: 26000, discount: 0, compliment: false, note: null, order_item_modifiers: [] },
        { id: 'i2', line_no: 2, name: 'Kopi', qty: 1, voided_qty: 1, unit_price: 15000, modifiers_price: 0, line_total: 15000, discount: 0, compliment: false, note: null, order_item_modifiers: [] },
      ],
    }))
    expect(bill.void_status).toBe('partial')
    expect(refundedOf(bill)).toBe(15000)
    expect(voidApprovalLabel(bill.voids[0]!)).toBe('PIN Rina')
    expect(summarize([bill])).toMatchObject({ received: 41000, refunded: 15000, net: 26000, byMethod: [{ name: 'Tunai', amount: 26000 }] })
    const src = sourceFromBill(bill)
    expect(src.ref).toEqual({ bill_id: 'b1' })
    expect(src.lines.map(l => [l.key, l.unit, l.voided])).toEqual([['#1', 13000, 0], ['#2', 15000, 1]])
    expect(src.refunded).toEqual([{ method_id: 'm-cash', amount: 15000 }])
    expect(src.cash_rounding_step).toBe(100)
    // Data lama tanpa kolom void.
    expect(toSaleBill(raw())).toMatchObject({ void_status: 'none', voids: [] })
  })

  it('tarif basis poin', () => {
    expect(formatRate(1000)).toBe('10%')
    expect(formatRate(1050)).toBe('10,5%')
  })
})
