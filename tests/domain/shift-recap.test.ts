import { describe, expect, it } from 'vitest'
import type { Entry, SaleMeta } from '../../src/lib/outbox'
import { localRecapNumbers, shiftRecapText, type ShiftRecap } from '../../src/lib/shift-recap'

const methods = [
  { id: 'cash', name: 'Tunai', kind: 'cash' },
  { id: 'qris', name: 'QRIS', kind: 'qris' },
]

function sale(over: Partial<SaleMeta>, payload: Record<string, unknown>, status: Entry['status'] = 'sent', shift = 's1'): Entry {
  const meta: SaleMeta = {
    bill_number: 'B',
    business_date: '2026-12-11',
    seq: 1,
    queue_number: null,
    total: 0,
    cash: 0,
    change: 0,
    cash_rounding: 0,
    label: 'Bawa Pulang',
    payment: 'Tunai',
    ordered_at: '2026-12-11T03:00:00Z',
    ...over,
  }
  return { kind: 'sale', shift_id: shift, payload, meta, created_at: meta.ordered_at, status, attempts: 0 }
}

const base: ShiftRecap = {
  outlet: 'Kontinu BDG',
  shiftNumber: 3,
  businessDate: '2026-12-11',
  openedAt: '2026-12-11T03:49:00Z',
  closedAt: '2026-12-11T10:02:00Z',
  timeZone: 'Asia/Jakarta',
  cashier: 'Budi',
  transactions: 42,
  voids: 1,
  portions: 87,
  payments: [
    { name: 'Tunai', amount: 1_250_000 },
    { name: 'QRIS', amount: 980_000 },
  ],
  refunds: 0,
  discount: 35_000,
  compliment: 20_000,
  cash: { opening: 200_000, expected: 1_450_000, counted: 1_445_000 },
}

describe('shiftRecapText', () => {
  it('menyusun rekap chat dengan pembayaran, kas, dan selisih', () => {
    const text = shiftRecapText(base)
    expect(text.split('\n')[0]).toBe('*Rekap Shift 3 – Kontinu BDG*')
    expect(text).toContain('Jumat, 11 Des 2026 · 10.49–17.02')
    expect(text).toContain('Kasir: Budi')
    expect(text).toContain('Transaksi: 42 (void 1)')
    expect(text).toContain('• QRIS: Rp980.000')
    expect(text).toMatch(/Total: Rp\s?2\.230\.000/)
    expect(text).toContain('Diskon: Rp35.000 · Compliment: Rp20.000')
    expect(text).toContain('• Selisih: kurang Rp5.000')
    expect(text).not.toContain('belum terkirim')
  })

  it('tanpa tunai tidak menampilkan bagian kas; data tablet diberi catatan', () => {
    const text = shiftRecapText({ ...base, cash: null, discount: 0, compliment: 0, payments: [], unsynced: true })
    expect(text).not.toContain('\nKas\n')
    expect(text).not.toContain('Diskon')
    expect(text).toContain('• Belum ada')
    expect(text).toContain('belum terkirim')
  })
})

describe('localRecapNumbers', () => {
  it('mengurangi porsi yang di-void, hanya dari struk shift ini', () => {
    const voided = (order_id: string, lines: Record<string, number>, status: Entry['status'] = 'pending'): Entry => ({
      kind: 'void', shift_id: 's1', payload: {}, meta: { order_id, lines, refund: 0 } as never, created_at: '', status, attempts: 0,
    })
    const entries: Entry[] = [
      sale({}, { id: 'a', items: [{ qty: 2 }, { qty: 1 }], payments: [] }),
      voided('a', { '#1': 1 }),
      voided('a', { '#2': 1 }, 'failed'),
      voided('tidak-ada', { '#1': 5 }),
    ]
    expect(localRecapNumbers(entries, 's1', methods).portions).toBe(2)
  })

  it('menjumlahkan penjualan shift ini per metode, tanpa yang ditolak', () => {
    const entries: Entry[] = [
      sale({ total: 30_000, cash: 30_000, discount: 5_000 }, { items: [{ qty: 2 }], payments: [{ method_id: 'cash', tendered: 50_000 }] }, 'pending'),
      sale({ total: 25_000, payment: 'QRIS', compliment: 10_000 }, { items: [{ qty: 1 }, { qty: 1 }], payments: [{ method_id: 'qris', amount: 25_000 }] }),
      sale({ total: 40_000, payment: 'GoFood', label: 'GoFood' }, { items: [{ qty: 3 }], payments: [] }),
      sale({ total: 99_000, cash: 99_000 }, { items: [{ qty: 9 }], payments: [] }, 'failed'),
      sale({ total: 11_000, cash: 11_000 }, { items: [{ qty: 1 }], payments: [] }, 'sent', 'lain'),
      { kind: 'void', shift_id: 's1', payload: {}, meta: { refund: 8_000 } as never, created_at: '', status: 'sent', attempts: 0 },
    ]
    const r = localRecapNumbers(entries, 's1', methods)
    expect(r.transactions).toBe(3)
    expect(r.portions).toBe(7)
    expect(r.payments).toEqual([
      { name: 'Tunai', amount: 30_000 },
      { name: 'QRIS', amount: 25_000 },
      { name: 'GoFood', amount: 40_000 },
    ])
    expect(r.voids).toBe(1)
    expect(r.refunds).toBe(8_000)
    expect(r.discount).toBe(5_000)
    expect(r.compliment).toBe(10_000)
    expect(r.unsynced).toBe(true)
  })
})
