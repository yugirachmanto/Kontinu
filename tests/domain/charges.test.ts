import { describe, expect, it } from 'vitest'
import { calculateTotals } from '../../src/domain/bill'
import { roundToStep } from '../../src/domain/money'
import { formatRate, parseRate, toChargeSettings, type ChargeRow } from '../../src/lib/charges'

describe('parseRate', () => {
  it.each([
    ['10', 1000],
    ['11,5', 1150],
    ['2.75', 275],
    ['10 %', 1000],
    ['0', 0],
    ['100', 10000],
  ])('%s → %d', (input, expected) => expect(parseRate(input)).toBe(expected))

  it('kosong berarti tidak diisi', () => expect(parseRate(' ')).toBeNull())

  it.each(['10,555', '-5', 'sepuluh', '100,01', '1.000'])('%s tidak sah', input => expect(parseRate(input)).toBeUndefined())
})

describe('formatRate', () => {
  it.each([
    [1000, '10'],
    [1150, '11,5'],
    [275, '2,75'],
    [5, '0,05'],
  ])('%d → %s', (bps, expected) => expect(formatRate(bps)).toBe(expected))
})

const row: ChargeRow = {
  tax_enabled: true,
  tax_bps: 1000,
  tax_included: false,
  service_enabled: true,
  service_bps: 500,
  service_included: false,
  service_taxable: true,
  cash_rounding_step: 100,
}

describe('toChargeSettings', () => {
  it('pajak 10% dari harga + service 5%', () => {
    const totals = calculateTotals([{ id: 'a', qty: 1, unitPrice: 54_750 }], toChargeSettings(row))
    expect(totals).toMatchObject({ net: 54_750, service: 2_738, tax: 5_749, rounding: 0, total: 63_237 })
    // Tunai dibayar dengan pembulatan ke bawah.
    expect(roundToStep(totals.total, row.cash_rounding_step, 'down')).toBe(63_200)
  })

  it('yang nonaktif tidak dihitung walau tarifnya tersimpan', () => {
    const settings = toChargeSettings({ ...row, tax_enabled: false, service_enabled: false })
    expect(calculateTotals([{ id: 'a', qty: 2, unitPrice: 10_000 }], settings).total).toBe(20_000)
  })

  it('jenis pesanan tanpa service tetap kena pajak', () => {
    const totals = calculateTotals([{ id: 'a', qty: 1, unitPrice: 100_000 }], toChargeSettings(row, false))
    expect(totals).toMatchObject({ service: 0, tax: 10_000, total: 110_000 })
  })
})
