import { describe, expect, it } from 'vitest'
import { localExpectedCash, type Entry, type SaleMeta } from '../../src/lib/outbox'
import {
  isVoidMeta,
  orderState,
  refundOptions,
  refundWith,
  sourceFromEntry,
  voidPlan,
  withQueuedVoids,
  type RefundOption,
  type VoidMeta,
  type VoidSource,
} from '../../src/lib/void'

const cash: RefundOption = { method_id: 'cash', name: 'Tunai', kind: 'cash' }
const qris: RefundOption = { method_id: 'qris', name: 'QRIS', kind: 'qris' }
const gofood: RefundOption = { method_id: 'gofood', name: 'GoFood', kind: 'channel' }

/** Pajak 10% di luar harga, pembulatan tunai Rp100: sama dengan tests/db/voids.test.ts. */
const base: Omit<VoidSource, 'lines' | 'payments'> = {
  ref: { bill_id: 'b1' },
  order_id: 'o1',
  number: 'U1-K1-261208-1',
  online: false,
  tax_bps: 1000,
  tax_included: false,
  service_bps: 0,
  service_included: false,
  service_taxable: true,
  cash_rounding_step: 100,
  order_discount: null,
  refunded: [],
}

const line = (n: number, name: string, qty: number, unit: number, extra: Partial<VoidSource['lines'][number]> = {}) => ({
  key: `#${n}`,
  ref: { order_item_id: `i${n}` },
  name,
  qty,
  voided: 0,
  unit,
  compliment: false,
  discount: null,
  ...extra,
})

describe('hitung ulang total (cermin app.order_state)', () => {
  // Kopi 3 x 15.000 diskon 10%, Teh 10.000, diskon pesanan Rp2.000: total 53.350, dibayar tunai 53.300.
  const src: VoidSource = {
    ...base,
    lines: [line(1, 'Kopi', 3, 15000, { discount: { mode: 'percent', value: 1000 } }), line(2, 'Es Teh', 1, 10000)],
    order_discount: { mode: 'amount', value: 2000 },
    payments: [{ ...cash, amount: 53300 }],
  }

  it('total sebelum dan sesudah void 1 Kopi sama dengan server', () => {
    expect(orderState(src).total).toBe(53350)
    const plan = voidPlan(src, { '#1': 1 })
    expect(plan.full).toBe(false)
    expect(plan.after).toMatchObject({ gross: 40000, discount: 5000, tax: 3500, total: 38500 })
    expect(plan.due).toBe(14850)
    expect(refundWith(src, plan.due, cash)).toEqual({ refunds: [{ method_id: 'cash', amount: 14800 }], given: 14800, rounding: -50 })
  })

  it('void sisanya: semua yang dibayar dan belum dikembalikan', () => {
    const after: VoidSource = {
      ...src,
      lines: src.lines.map(l => (l.key === '#1' ? { ...l, voided: 1 } : l)),
      refunded: [{ method_id: 'cash', amount: 14800 }],
    }
    const plan = voidPlan(after)
    expect(plan.full).toBe(true)
    expect(plan.due).toBe(38500)
  })

  it('diskon rupiah dipotong bila melebihi sisa', () => {
    const s: VoidSource = { ...base, lines: [line(1, 'Kopi', 2, 15000, { discount: { mode: 'amount', value: 20000 } })], payments: [] }
    expect(orderState(s, { '#1': 1 })).toMatchObject({ gross: 15000, discount: 15000, total: 0 })
  })

  it('compliment yang di-void tidak dikembalikan uangnya', () => {
    const s: VoidSource = {
      ...base,
      lines: [line(1, 'Kopi', 1, 15000), line(2, 'Es Teh', 2, 10000, { compliment: true })],
      payments: [{ ...cash, amount: 16500 }],
    }
    const plan = voidPlan(s, { '#2': 1 })
    expect(plan).toMatchObject({ full: false, due: 0 })
    expect(refundWith(s, 0, cash)).toEqual({ refunds: [], given: 0, rounding: 0 })
  })
})

describe('metode pengembalian', () => {
  const src: VoidSource = {
    ...base,
    lines: [line(1, 'Kopi', 2, 15000)],
    payments: [{ ...qris, amount: 20000 }, { ...cash, amount: 13000 }],
  }

  it('tunai, atau non-tunai yang dipakai struk ini selama sisanya cukup', () => {
    expect(refundOptions(src, 16500, cash).map(o => o.name)).toEqual(['Tunai', 'QRIS'])
    const used = { ...src, refunded: [{ method_id: 'qris', amount: 16500 }] }
    expect(refundOptions(used, 16500, cash).map(o => o.name)).toEqual(['Tunai'])
    expect(refundWith(src, 16500, qris)).toEqual({ refunds: [{ method_id: 'qris', amount: 16500 }], given: 16500, rounding: 0 })
  })

  it('tunai nonaktif: tunai hanya bila struk ini dibayar tunai', () => {
    expect(refundOptions(src, 16500, cash, false).map(o => o.name)).toEqual(['Tunai', 'QRIS'])
    const qrisOnly = { ...src, payments: [{ ...qris, amount: 33000 }] }
    expect(refundOptions(qrisOnly, 16500, cash, false).map(o => o.name)).toEqual(['QRIS'])
    expect(refundOptions(qrisOnly, 16500, cash).map(o => o.name)).toEqual(['Tunai', 'QRIS'])
  })

  it('pesanan online hanya lewat kanal', () => {
    const online = { ...src, online: true, payments: [{ ...gofood, amount: 33000 }] }
    expect(refundOptions(online, 33000, cash)).toEqual([gofood])
  })
})

describe('void dari antrean tablet', () => {
  const saleMeta: SaleMeta = {
    bill_number: 'U1-K1-261208-7',
    business_date: '2026-12-08',
    seq: 7,
    queue_number: null,
    total: 44000,
    cash: 44000,
    change: 1500,
    cash_rounding: 0,
    label: 'Makan di Tempat',
    payment: 'Tunai',
    ordered_at: '2026-12-08T02:00:00Z',
    item_names: ['Kopi', 'Es Teh'],
  }
  const saleEntry: Entry = {
    key: 1,
    kind: 'sale',
    shift_id: 's1',
    payload: {
      id: 'o7',
      order_type: 'dine_in',
      items: [
        { qty: 2, unit_price: 12000, modifier_prices: { m1: 3000 } },
        { qty: 1, unit_price: 10000 },
      ],
      payments: [{ method_id: 'cash', tendered: 40000 }],
      charges: { tax_bps: 1000, tax_included: false, service_bps: 0, service_included: false, service_taxable: true, cash_rounding_step: 100 },
    },
    meta: saleMeta,
    created_at: '2026-12-08T02:00:00Z',
    status: 'pending',
    attempts: 0,
  }
  const voidMeta: VoidMeta = {
    order_id: 'o7',
    bill_number: saleMeta.bill_number,
    kind: 'partial',
    refund: 11000,
    cash: 11000,
    method: 'Tunai',
    reason: 'wrong_input',
    voided_at: '2026-12-08T02:10:00Z',
    lines: { '#2': 1 },
  }
  const voidEntry = (status: Entry['status']): Entry => ({
    key: 2,
    kind: 'void',
    shift_id: 's1',
    payload: { order_id: 'o7', refunds: [{ method_id: 'cash', amount: 11000 }] },
    meta: voidMeta,
    created_at: '2026-12-08T02:10:00Z',
    status,
    attempts: 0,
  })

  it('struk dari penjualan di antrean: harga dengan pilihan tambahan, nama item, nomor baris', () => {
    const src = sourceFromEntry(saleEntry, [saleEntry], [cash, qris])
    expect(src.ref).toEqual({ order_id: 'o7' })
    expect(src.lines.map(l => [l.key, l.name, l.unit, l.ref])).toEqual([
      ['#1', 'Kopi', 15000, { line_no: 1 }],
      ['#2', 'Es Teh', 10000, { line_no: 2 }],
    ])
    expect(orderState(src).total).toBe(44000)
    expect(src.payments).toEqual([{ ...cash, amount: 44000 }])
    expect(voidPlan(src, { '#2': 1 }).due).toBe(11000)
  })

  it('void di antrean ikut dihitung; yang ditolak tidak', () => {
    const queued = sourceFromEntry(saleEntry, [saleEntry, voidEntry('pending')], [cash])
    expect(queued.lines.map(l => l.voided)).toEqual([0, 1])
    expect(queued.refunded).toEqual([{ method_id: 'cash', amount: 11000 }])
    expect(sourceFromEntry(saleEntry, [saleEntry, voidEntry('failed')], [cash]).lines.map(l => l.voided)).toEqual([0, 0])
  })

  it('struk dari server: hanya void yang belum terkirim ditambahkan', () => {
    const server: VoidSource = { ...base, order_id: 'o7', lines: [line(1, 'Kopi', 2, 15000), line(2, 'Es Teh', 1, 10000)], payments: [] }
    expect(withQueuedVoids([voidEntry('sent')], server, true).lines.map(l => l.voided)).toEqual([0, 0])
    expect(withQueuedVoids([voidEntry('pending')], server, true).lines.map(l => l.voided)).toEqual([0, 1])
  })

  it('tunai void mengurangi kas seharusnya, kecuali yang ditolak', () => {
    const opened: Entry = {
      kind: 'open_shift',
      shift_id: 's1',
      payload: {},
      meta: { business_date: '2026-12-08', opening_cash: 100000, opened_at: '2026-12-08T01:00:00Z' },
      created_at: '2026-12-08T01:00:00Z',
      status: 'sent',
      attempts: 0,
    }
    const shift = { id: 's1', opening_cash: 100000 }
    expect(localExpectedCash([opened, saleEntry, voidEntry('pending')], shift)).toBe(100000 + 44000 - 11000)
    expect(localExpectedCash([opened, saleEntry, voidEntry('failed')], shift)).toBe(100000 + 44000)
    expect(isVoidMeta(voidMeta)).toBe(true)
    expect(isVoidMeta(saleMeta)).toBe(false)
  })
})
