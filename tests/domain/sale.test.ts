import { describe, expect, it } from 'vitest'
import type { ChargeRow } from '../../src/lib/charges'
import {
  addLine,
  billNumber,
  cartTotals,
  discountAmount,
  discountLabel,
  withinLimit,
  linePrice,
  modifierProblem,
  quickCash,
  replaceLine,
  settle,
  unitPrice,
  unsentQtyByItem,
  type SaleChannel,
  type SellItem,
  searchItems,
} from '../../src/lib/sale'

const teh: SellItem = {
  id: 'teh',
  category_id: 'minuman',
  name: 'Es Teh',
  price: 10000,
  groups: [
    { id: 'gula', name: 'Gula', min_select: 1, max_select: 1, modifiers: [{ id: 'normal', name: 'Normal', extra_price: 0 }, { id: 'less', name: 'Less', extra_price: 0 }] },
    { id: 'topping', name: 'Topping', min_select: 0, max_select: 2, modifiers: [{ id: 'boba', name: 'Boba', extra_price: 3000 }] },
  ],
}
const gofood: SaleChannel = { id: 'gofood', name: 'GoFood', markup_bps: 2000, rounding_step: 500, special: {} }
const noCharges: ChargeRow = {
  tax_enabled: false, tax_bps: 0, tax_included: false, service_enabled: false, service_bps: 0,
  service_included: false, service_taxable: true, cash_rounding_step: 100,
}

describe('harga', () => {
  it('harga kanal: kenaikan dibulatkan ke atas, harga khusus dipakai apa adanya', () => {
    expect(unitPrice(teh, null)).toBe(10000)
    expect(unitPrice(teh, gofood)).toBe(12000)
    expect(unitPrice(teh, { ...gofood, special: { teh: 11000 } })).toBe(11000)
    expect(linePrice(teh, { modifierIds: ['normal', 'boba'] }, gofood)).toBe(15000)
  })

  it('aturan pilihan tambahan', () => {
    expect(modifierProblem(teh.groups, [])).toBe('Pilih Gula.')
    expect(modifierProblem(teh.groups, ['normal', 'less'])).toBe('Gula paling banyak 1.')
    expect(modifierProblem(teh.groups, ['less', 'boba'])).toBe('')
  })
})

describe('keranjang', () => {
  it('baris yang sama digabung, catatan berbeda dipisah', () => {
    let cart = addLine([], { itemId: 'teh', modifierIds: ['boba', 'less'], qty: 1, note: '' })
    cart = addLine(cart, { itemId: 'teh', modifierIds: ['less', 'boba'], qty: 2, note: ' ' })
    cart = addLine(cart, { itemId: 'teh', modifierIds: ['less', 'boba'], qty: 1, note: 'Es sedikit' })
    expect(cart.map(l => l.qty)).toEqual([3, 1])
  })

  it('ubah pilihan baris: tetap di posisinya, atau bergabung bila jadi sama dengan baris lain', () => {
    let cart = addLine([], { itemId: 'teh', modifierIds: ['less'], qty: 1, note: '' })
    cart = addLine(cart, { itemId: 'kopi', modifierIds: [], qty: 1, note: '' })
    cart = addLine(cart, { itemId: 'teh', modifierIds: ['boba'], qty: 2, note: '' })
    const changed = replaceLine(cart, cart[0]!.key, { itemId: 'teh', modifierIds: ['normal'], qty: 3, note: 'panas' })
    expect(changed.map(l => [l.itemId, l.modifierIds.join(), l.qty, l.note])).toEqual([
      ['teh', 'normal', 3, 'panas'],
      ['kopi', '', 1, ''],
      ['teh', 'boba', 2, ''],
    ])
    const merged = replaceLine(changed, changed[0]!.key, { itemId: 'teh', modifierIds: ['boba'], qty: 1, note: '' })
    expect(merged.map(l => [l.itemId, l.qty])).toEqual([
      ['kopi', 1],
      ['teh', 3],
    ])
  })

  it('total keranjang memakai modul hitung', () => {
    const cart = addLine([], { itemId: 'teh', modifierIds: ['less', 'boba'], qty: 2, note: '' })
    const totals = cartTotals(cart, new Map([['teh', teh]]), { ...noCharges, tax_enabled: true, tax_bps: 1000 }, true, null)
    expect(totals).toMatchObject({ gross: 26000, tax: 2600, total: 28600 })
    expect(cartTotals([], new Map(), noCharges, true, null)).toBeNull()
  })
})

describe('diskon dan compliment', () => {
  const kopi: SellItem = { id: 'kopi', category_id: 'minuman', name: 'Kopi', price: 15000, groups: [] }
  const items = new Map([['kopi', kopi], ['teh', teh]])
  const approval = { by: 'own' as const }
  const tax10 = { ...noCharges, tax_enabled: true, tax_bps: 1000 }

  it('persen dibulatkan ke bawah; batas tanpa persetujuan', () => {
    expect(discountAmount(9999, { mode: 'percent', value: 1000 })).toBe(999)
    expect(discountAmount(9999, { mode: 'amount', value: 500 })).toBe(500)
    expect(withinLimit(1000, 10000, 1000)).toBe(true)
    expect(withinLimit(1001, 10000, 1000)).toBe(false)
    expect(withinLimit(1, 10000, 0)).toBe(false)
    expect(discountLabel({ mode: 'percent', value: 1250 })).toBe('12,5%')
    expect(discountLabel({ mode: 'amount', value: 5000 })).toBe('Rp5.000')
  })

  it('sama dengan hitungan server: diskon baris, diskon pesanan, lalu pajak', () => {
    let cart = addLine([], { itemId: 'kopi', modifierIds: [], qty: 2, note: '' })
    cart = addLine(cart, { itemId: 'teh', modifierIds: ['normal'], qty: 1, note: '' })
    cart = cart.map(l => (l.itemId === 'kopi' ? { ...l, discount: { mode: 'percent' as const, value: 1000, reason: '', approval } } : l))
    const totals = cartTotals(cart, items, tax10, true, null, { mode: 'amount', value: 2000 })!
    expect(totals.lines[cart[0]!.key]).toEqual({ value: 30000, discount: 3000 })
    expect(totals).toMatchObject({ gross: 40000, orderBase: 37000, orderDiscount: 2000, discount: 5000, tax: 3500, total: 38500, problem: '' })
  })

  it('compliment tidak ditagih; semua compliment berarti total 0', () => {
    const compliment = { type_id: 't', type_name: 'Officer Compliment', reason: '', approval }
    const cart = addLine([], { itemId: 'kopi', modifierIds: [], qty: 1, note: '' }).map(l => ({ ...l, compliment }))
    expect(cartTotals(cart, items, tax10, true, null)).toMatchObject({ gross: 0, total: 0, complimentValue: 15000 })
  })

  it('diskon melebihi nilai ditandai', () => {
    const cart = addLine([], { itemId: 'kopi', modifierIds: [], qty: 1, note: '' })
    const line = cart.map(l => ({ ...l, discount: { mode: 'amount' as const, value: 20000, reason: '', approval } }))
    expect(cartTotals(line, items, noCharges, true, null)!.problem).toBe('Diskon Kopi melebihi harganya.')
    expect(cartTotals(cart, items, noCharges, true, null, { mode: 'amount', value: 16000 })!.problem).toBe('Diskon pesanan melebihi nilai pesanan.')
  })

  it('menu yang sama tidak digabung ke baris yang sudah didiskon', () => {
    const first = addLine([], { itemId: 'kopi', modifierIds: [], qty: 1, note: '' })
    const adjusted = first.map(l => ({ ...l, discount: { mode: 'percent' as const, value: 1000, reason: '', approval } }))
    const cart = addLine(addLine(adjusted, { itemId: 'kopi', modifierIds: [], qty: 1, note: '' }), { itemId: 'kopi', modifierIds: [], qty: 1, note: '' })
    expect(cart.map(l => [l.key, l.qty])).toEqual([['kopi||', 1], ['kopi||#2', 2]])
  })
})

describe('bayar', () => {
  it('sisa tunai dibulatkan ke bawah, kembalian dari tunai', () => {
    expect(settle(41000, 10300, 500, 50000)).toEqual({ remainder: 30700, cashDue: 30500, rounding: -200, change: 19500, short: 0, overpaid: false })
    expect(settle(15000, 0, 100, 10000)).toMatchObject({ cashDue: 15000, short: 5000, change: 0 })
    expect(settle(15000, 16000, 100, 0)).toMatchObject({ remainder: 0, overpaid: true })
  })

  it('tombol uang cepat', () => {
    expect(quickCash(41000)).toEqual([41000, 50000, 60000, 100000])
    expect(quickCash(100000)).toEqual([100000])
  })

  it('nomor struk sama dengan susunan server', () => {
    expect(billNumber('U1', 1, '2026-12-07', 12)).toBe('U1-K1-261207-0012')
  })
})

describe('angka di tombol menu kasir', () => {
  it('menjumlahkan semua pilihan satu menu; item yang sudah dikirim ke dapur tidak dihitung', () => {
    let cart = addLine([], { itemId: 'kopi', modifierIds: ['large'], qty: 1, note: '' })
    cart = addLine(cart, { itemId: 'kopi', modifierIds: [], qty: 2, note: '' })
    cart = addLine(cart, { itemId: 'kopi', modifierIds: ['large'], qty: 1, note: '' })
    cart = addLine(cart, { itemId: 'teh', modifierIds: [], qty: 1, note: 'tanpa es' })
    const sent = { key: 'k', itemId: 'teh', modifierIds: [], qty: 5, note: '', locked: { name: 'Es Teh', unit_price: 8000, modifiers: [] } }
    const counts = unsentQtyByItem([...cart, sent as never])
    expect(counts).toEqual(new Map([['kopi', 4], ['teh', 1]]))
    expect(unsentQtyByItem([sent as never]).size).toBe(0)
  })
})

describe('pencarian menu', () => {
  const menu = [{ name: 'Nasi Goreng Spesial' }, { name: 'Mie Goreng' }, { name: 'Es Teh Manis' }]
  const found = (q: string) => searchItems(menu, q).map(i => i.name)

  it('semua kata harus ada, urutan dan huruf besar bebas', () => {
    expect(found('goreng')).toEqual(['Nasi Goreng Spesial', 'Mie Goreng'])
    expect(found(' SPESIAL nasi ')).toEqual(['Nasi Goreng Spesial'])
    expect(found('soto')).toEqual([])
    expect(found('')).toHaveLength(3)
  })
})
