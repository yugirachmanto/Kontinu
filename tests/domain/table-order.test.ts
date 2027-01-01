import { describe, expect, it } from 'vitest'
import type { Entry } from '../../src/lib/outbox'
import { renderPlainText } from '../../src/lib/printing/escpos'
import { cartTotals, type SellItem } from '../../src/lib/sale'
import {
  chargeRowOf,
  elapsed,
  keptOrders,
  kitchenItems,
  kitchenTicket,
  openOrders,
  rejectedKitchen,
  sentCart,
  sentLines,
  tableCharges,
  unpaidTables,
  type KitchenMeta,
  type LocalTableOrder,
  type SentLine,
} from '../../src/lib/table-order'

const kopi: SellItem = {
  id: 'kopi',
  category_id: 'c',
  name: 'Kopi',
  price: 15000,
  groups: [{ id: 'g', name: 'Gula', min_select: 0, max_select: 1, modifiers: [{ id: 'aren', name: 'Gula Aren', extra_price: 3000 }] }],
}
const teh: SellItem = { id: 'teh', category_id: 'c', name: 'Es Teh', price: 10000, groups: [] }
const items = new Map([
  ['kopi', kopi],
  ['teh', teh],
])

const line = (over: Partial<SentLine> = {}): SentLine => ({ menu_item_id: 'teh', name: 'Es Teh', qty: 1, unit_price: 10000, modifiers: [], note: null, ...over })

function kitchen(id: string, lines: SentLine[], status: Entry['status'], result?: Record<string, unknown>): Entry {
  const meta: KitchenMeta = { table_order_id: id, table_name: 'T1', lines, sent_at: '2026-12-09T05:00:00Z', printed: false }
  return { kind: 'kitchen', shift_id: 's', payload: {}, meta, created_at: meta.sent_at, status, attempts: 0, result }
}

describe('pesanan meja', () => {
  it('pajak dan service dikunci dalam bentuk server, dan bisa dihitung ulang', () => {
    const charges = { tax_enabled: true, tax_bps: 1000, tax_included: false, service_enabled: true, service_bps: 500, service_included: false, service_taxable: true, cash_rounding_step: 100 }
    const locked = tableCharges(charges, true, 1000)
    expect(locked).toEqual({ tax_bps: 1000, tax_included: false, service_bps: 500, service_included: false, service_taxable: true, cash_rounding_step: 100, discount_free_bps: 1000 })
    expect(tableCharges(charges, false, 0).service_bps).toBe(0)
    // 10.000 + service 500 + pajak 1.050.
    const totals = cartTotals(sentCart([line()]), new Map(), chargeRowOf(locked), true, null)
    expect(totals?.total).toBe(11550)
  })

  it('jenis pajak ikut dikunci bila tablet tahu; tablet lama tidak mengirimnya', () => {
    const charges = { tax_enabled: true, tax_bps: 1100, tax_included: false, service_enabled: false, service_bps: 0, service_included: false, service_taxable: false, cash_rounding_step: 1 }
    expect(tableCharges({ ...charges, tax_type: 'ppn' }, true, 0).tax_type).toBe('ppn')
    expect(chargeRowOf(tableCharges({ ...charges, tax_type: 'ppn' }, true, 0)).tax_type).toBe('ppn')
    expect('tax_type' in tableCharges(charges, true, 0)).toBe(false)
  })

  it('isi terkirim: jawaban server dipakai bila sudah terkirim; yang ditolak tidak dihitung', () => {
    const entries = [
      kitchen('a', [line({ unit_price: 9000 })], 'sent', { number: 1, items: [line()] }),
      kitchen('a', [line({ qty: 2 })], 'pending'),
      kitchen('a', [line({ qty: 5 })], 'failed'),
      kitchen('b', [line()], 'sent', { items: [line()] }),
    ]
    expect(sentLines(entries, 'a').map(l => [l.qty, l.unit_price])).toEqual([
      [1, 10000],
      [2, 10000],
    ])
    expect(rejectedKitchen(entries, 'a')).toHaveLength(1)
  })

  it('baris terkirim yang sama digabung, harga terkunci walau menu berubah, dan tidak bercampur dengan draf', () => {
    const cart = sentCart([line(), line({ qty: 2 }), line({ note: 'tanpa es' }), line({ unit_price: 12000 })])
    expect(cart.map(l => [l.qty, l.note, l.locked?.unit_price])).toEqual([
      [3, '', 10000],
      [1, 'tanpa es', 10000],
      [1, '', 12000],
    ])
    // Harga menu sekarang 12.000, tetapi yang terkunci tetap dipakai: 3 x 10.000 + 10.000 + 12.000.
    const now = new Map([['teh', { ...teh, price: 12000 }]])
    expect(cartTotals(cart, now, chargeRowOf(tableCharges({ ...chargeRowOf({ tax_bps: 0, tax_included: false, service_bps: 0, service_included: false, service_taxable: false, cash_rounding_step: 1, discount_free_bps: 0 }) }, false, 0)), true, null)?.total).toBe(52000)
    // Menu yang sudah tidak dijual tetap tertagih.
    expect(cartTotals(cart, new Map(), chargeRowOf(tableCharges(chargeRowOf({ tax_bps: 0, tax_included: false, service_bps: 0, service_included: false, service_taxable: false, cash_rounding_step: 1, discount_free_bps: 0 }), false, 0)), true, null)?.total).toBe(52000)
  })

  it('draf jadi kiriman: harga menu dan pilihan tambahan saat dikirim', () => {
    const { payload, lines } = kitchenItems(
      [
        { key: 'a', itemId: 'kopi', modifierIds: ['aren'], qty: 2, note: '' },
        { key: 'b', itemId: 'hilang', modifierIds: [], qty: 1, note: '' },
      ],
      items,
    )
    expect(payload).toEqual([{ menu_item_id: 'kopi', qty: 2, modifiers: ['aren'], modifier_prices: { aren: 3000 }, unit_price: 15000, note: null }])
    expect(lines[0]).toMatchObject({ name: 'Kopi', modifiers: [{ id: 'aren', group_name: 'Gula', name: 'Gula Aren', extra_price: 3000 }] })
  })

  it('meja terbuka per meja; meja lunas dibuang setelah dua hari', () => {
    const order = (id: string, status: 'open' | 'paid', closed_at?: string): LocalTableOrder => ({
      id, table_id: `t-${id}`, table_name: id, opened_at: '2026-12-01T00:00:00Z', charges: tableCharges(chargeRowOf({ tax_bps: 0, tax_included: false, service_bps: 0, service_included: false, service_taxable: false, cash_rounding_step: 1, discount_free_bps: 0 }), false, 0), drafts: [], status, closed_at,
    })
    const list = [order('a', 'open'), order('b', 'paid', '2026-12-01T00:00:00Z'), order('c', 'paid', '2026-12-08T12:00:00Z')]
    expect([...openOrders(list).keys()]).toEqual(['t-a'])
    expect(keptOrders(list, new Date('2026-12-09T00:00:00Z')).map(o => o.id)).toEqual(['a', 'c'])
  })

  it('lama terbuka dan tiket dapur tanpa harga', () => {
    const now = new Date('2026-12-09T06:20:00Z')
    expect(elapsed('2026-12-09T06:05:00Z', now)).toBe('15 mnt')
    expect(elapsed('2026-12-09T05:00:00Z', now)).toBe('1 j 20 mnt')
    const text = renderPlainText(
      kitchenTicket({ table_name: 'T1', sent_at: '2026-12-09T05:07:00Z', lines: [line({ qty: 2, note: 'tanpa es' }), line({ menu_item_id: 'kopi', name: 'Kopi', modifiers: [{ id: 'aren', group_name: 'Gula', name: 'Gula Aren', extra_price: 3000 }] })] }, 3, 'Asia/Jakarta'),
    )
    expect(text).toContain('MEJA T1')
    expect(text).toContain('Kiriman 3 - 12:07:00')
    expect(text).toContain('2x Es Teh')
    expect(text).toContain('* tanpa es')
    expect(text).toContain('- Gula Aren')
    expect(text).not.toContain('10000')
  })
})

describe('meja belum bayar saat Tutup Shift', () => {
  const order = (id: string, name: string, over: Partial<LocalTableOrder> = {}): LocalTableOrder => ({
    id,
    table_id: name,
    table_name: name,
    opened_at: '2026-12-09T05:00:00Z',
    charges: {} as LocalTableOrder['charges'],
    drafts: [],
    status: 'open',
    ...over,
  })

  it('memuat meja dengan item terkirim atau belum dikirim, urut nama; kosong dan lunas tidak', () => {
    const draft = [{ key: 'k', itemId: 'teh', modifierIds: [], qty: 1, note: '' }]
    const orders = [
      order('a', 'A10', { drafts: draft }),
      order('b', 'A2'),
      order('c', 'A3'),
      order('d', 'A4', { status: 'paid', drafts: draft }),
    ]
    expect(unpaidTables(orders, [kitchen('b', [line()], 'sent')])).toEqual(['A2', 'A10'])
  })
})
