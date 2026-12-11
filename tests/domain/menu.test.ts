import { describe, expect, it } from 'vitest'
import { formatRupiah, guessRevenueGroup, isRevenueGroup, parsePrice, revenueGroupLabel, selectionRule } from '../../src/lib/menu'

describe('parsePrice', () => {
  it.each([
    ['12000', 12000],
    ['12.000', 12000],
    ['Rp 12.000', 12000],
    ['rp12.500', 12500],
    [' 1 500 ', 1500],
    ['0', 0],
  ])('%s → %d', (input, expected) => expect(parsePrice(input)).toBe(expected))

  it('kosong berarti tidak diisi', () => expect(parsePrice('  ')).toBeNull())

  it.each(['12,5', '-1000', 'dua ribu', '1e5', '1000000000'])('%s tidak sah', input =>
    expect(parsePrice(input)).toBeUndefined(),
  )
})

describe('tampilan', () => {
  it('format rupiah memakai titik ribuan', () => expect(formatRupiah(1250000)).toBe('Rp1.250.000'))

  it('aturan pilihan', () => {
    expect(selectionRule(0, 1)).toBe('Opsional, Pilih 1')
    expect(selectionRule(0, 3)).toBe('Opsional, Maks 3')
    expect(selectionRule(1, 1)).toBe('Wajib Pilih 1')
    expect(selectionRule(1, 2)).toBe('Wajib Pilih 1–2')
  })
})

describe('kelompok pendapatan', () => {
  it.each([
    ['Minuman', 'beverage'],
    ['Kopi Susu', 'beverage'],
    ['Es Teh', 'beverage'],
    ['Juices', 'beverage'],
    ['Makanan Berat', 'food'],
    ['Steak', 'food'],
    ['Tehnik', 'food'],
  ])('%s → %s', (name, group) => expect(guessRevenueGroup(name)).toBe(group))

  it('label dan pengecekan nilai', () => {
    expect(revenueGroupLabel('other')).toBe('Lainnya')
    expect(isRevenueGroup('beverage')).toBe(true)
    expect(isRevenueGroup('drinks')).toBe(false)
  })
})
