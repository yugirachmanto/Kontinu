import { describe, expect, it } from 'vitest'
import { calculateTotals, splitByItem, type BillPortion, type ChargeSettings, type OrderLine, type Totals } from '../../src/domain/bill'
import { allocate, roundToStep, splitEqually } from '../../src/domain/money'
import { businessDate, channelPrice } from '../../src/domain/rules'

const settings: ChargeSettings = {
  taxBps: 1000,
  serviceBps: 500,
  taxIncluded: false,
  serviceIncluded: false,
  serviceTaxable: true,
  roundingStep: 0,
  roundingMode: 'nearest',
}

const lines: OrderLine[] = [
  { id: 'teh', qty: 3, unitPrice: 10_000 },
  { id: 'nasi', qty: 2, unitPrice: 35_000, discount: 5_000 },
]

describe('calculateTotals', () => {
  it('menambahkan service lalu pajak atas nilai termasuk service', () => {
    expect(calculateTotals(lines, settings)).toEqual({
      gross: 100_000, discount: 5_000, net: 95_000, service: 4_750, tax: 9_975, rounding: 0, total: 109_725,
    })
  })

  it('tidak memajaki service bila diatur begitu', () => {
    expect(calculateTotals(lines, { ...settings, serviceTaxable: false }).tax).toBe(9_500)
  })

  it('mencatat pembulatan terpisah', () => {
    const totals = calculateTotals(lines, { ...settings, roundingStep: 500, roundingMode: 'up' })
    expect(totals.total).toBe(110_000)
    expect(totals.rounding).toBe(275)
  })

  it('harga yang sudah termasuk pajak dan service tidak berubah totalnya', () => {
    for (let price = 1; price <= 3_000; price += 7) {
      for (const serviceTaxable of [true, false]) {
        const totals = calculateTotals(
          [{ id: 'a', qty: 3, unitPrice: price * 13 }],
          { ...settings, taxIncluded: true, serviceIncluded: true, serviceTaxable },
        )
        expect(totals.total).toBe(price * 39)
        expect(totals.net + totals.service + totals.tax).toBe(totals.total)
      }
    }
  })

  it('hanya pajak yang sudah termasuk: service dan pajaknya ditambahkan', () => {
    const totals = calculateTotals([{ id: 'a', qty: 1, unitPrice: 110_000 }], { ...settings, taxIncluded: true })
    expect(totals).toMatchObject({ net: 100_000, service: 5_000, tax: 10_500, total: 115_500 })
  })

  it.each([
    ['jumlah nol', [{ id: 'a', qty: 0, unitPrice: 1_000 }]],
    ['jumlah negatif', [{ id: 'a', qty: -1, unitPrice: 1_000 }]],
    ['jumlah pecahan', [{ id: 'a', qty: 1.5, unitPrice: 1_000 }]],
    ['tanpa harga', [{ id: 'a', qty: 1, unitPrice: 0 }]],
    ['diskon terlalu besar', [{ id: 'a', qty: 1, unitPrice: 1_000, discount: 1_001 }]],
    ['baris kembar', [{ id: 'a', qty: 1, unitPrice: 1_000 }, { id: 'a', qty: 1, unitPrice: 1_000 }]],
  ])('menolak %s', (_, bad) => {
    expect(() => calculateTotals(bad, settings)).toThrow(RangeError)
  })

  it('menolak diskon pesanan yang melebihi nilainya', () => {
    expect(() => calculateTotals(lines, settings, 95_001)).toThrow(RangeError)
  })
})

describe('splitByItem', () => {
  const keys: (keyof Totals)[] = ['gross', 'discount', 'net', 'service', 'tax', 'rounding', 'total']
  const sum = (bills: Totals[], key: keyof Totals) => bills.reduce((s, b) => s + b[key], 0)

  it('jumlah semua bill sama persis dengan bill asal untuk berbagai pengaturan', () => {
    const order: OrderLine[] = [
      { id: 'a', qty: 3, unitPrice: 9_999, discount: 100 },
      { id: 'b', qty: 2, unitPrice: 33_333 },
      { id: 'c', qty: 1, unitPrice: 1 },
    ]
    const portions: BillPortion[] = [{ a: 1, b: 1 }, { a: 1, c: 1 }, { a: 1, b: 1 }]
    for (const taxIncluded of [true, false]) {
      for (const serviceIncluded of [true, false]) {
        for (const roundingStep of [0, 100, 500]) {
          for (const orderDiscount of [0, 1, 7_777]) {
            const s = { ...settings, taxIncluded, serviceIncluded, roundingStep }
            const whole = calculateTotals(order, s, orderDiscount)
            const bills = splitByItem(order, s, portions, orderDiscount)
            for (const key of keys) expect(sum(bills, key)).toBe(whole[key])
          }
        }
      }
    }
  })

  it.each<[string, BillPortion[]]>([
    ['porsi tertinggal', [{ teh: 3 }, { nasi: 1 }]],
    ['porsi berlebih', [{ teh: 3, nasi: 2 }, { nasi: 1 }]],
    ['porsi pecahan', [{ teh: 1.5, nasi: 2 }, { teh: 1.5 }]],
    ['bill kosong', [{ teh: 3, nasi: 2 }, {}]],
    ['baris asing', [{ teh: 3, nasi: 2 }, { kopi: 1 }]],
  ])('menolak %s', (_, portions) => {
    expect(() => splitByItem(lines, settings, portions)).toThrow(RangeError)
  })
})

describe('pembagian uang', () => {
  it('bagi rata tidak kehilangan rupiah', () => {
    expect(splitEqually(100_000, 3)).toEqual([33_334, 33_333, 33_333])
  })

  it('allocate menjaga jumlah', () => {
    for (let amount = 0; amount < 500; amount++) {
      expect(allocate(amount, [7, 0, 3, 11]).reduce((a, b) => a + b)).toBe(amount)
    }
    expect(allocate(10, [1, 0])).toEqual([10, 0])
  })

  it('membulatkan ke kelipatan', () => {
    expect(roundToStep(12_250, 500, 'nearest')).toBe(12_500)
    expect(roundToStep(12_249, 500, 'nearest')).toBe(12_000)
    expect(roundToStep(12_001, 500, 'up')).toBe(12_500)
    expect(roundToStep(12_499, 500, 'down')).toBe(12_000)
  })
})

describe('harga kanal dan tanggal bisnis', () => {
  const channel = { markupBps: 2000, roundingStep: 500 }

  it('memakai harga khusus bila diisi, selain itu persentase', () => {
    expect(channelPrice(10_000, channel)).toBe(12_000)
    expect(channelPrice(10_100, channel)).toBe(12_500)
    expect(channelPrice(35_000, channel, 45_000)).toBe(45_000)
    expect(() => channelPrice(0, channel)).toThrow(RangeError)
  })

  it('mengikuti zona waktu outlet dan jam ganti hari', () => {
    const at = new Date('2026-11-30T16:30:00Z') // 23.30 WIB, 00.30 WITA
    expect(businessDate(at, 'Asia/Jakarta')).toBe('2026-11-30')
    expect(businessDate(at, 'Asia/Makassar')).toBe('2026-12-01')
    expect(businessDate(at, 'Asia/Makassar', 4 * 60)).toBe('2026-11-30')
  })
})
