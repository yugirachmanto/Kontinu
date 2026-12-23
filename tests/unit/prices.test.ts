import { describe, expect, it } from 'vitest'
import { basePriceOn, outletPriceOn, specialPriceOn, upcoming, type PriceChange } from '../../src/lib/prices'

const base = (item: string, price: number, valid_from: string): PriceChange => ({ menu_item_id: item, level: 'base', outlet_id: null, channel_id: null, price, valid_from })
const outlet = (item: string, o: string, price: number | null, valid_from: string): PriceChange => ({ menu_item_id: item, level: 'outlet', outlet_id: o, channel_id: null, price, valid_from })
const special = (item: string, c: string, price: number | null, valid_from: string): PriceChange => ({ menu_item_id: item, level: 'channel', outlet_id: null, channel_id: c, price, valid_from })

describe('harga dasar', () => {
  const changes = [base('a', 16000, '2026-12-01'), base('a', 17000, '2026-12-10'), base('b', 99, '2026-12-01')]
  it('sebelum jadwal pertama memakai harga awal', () => expect(basePriceOn(changes, 'a', '2026-11-30', 15000)).toBe(15000))
  it('tanggal mulai itu sendiri sudah memakai harga baru', () => expect(basePriceOn(changes, 'a', '2026-12-01', 15000)).toBe(16000))
  it('yang terbaru di antara yang sudah lewat', () => {
    expect(basePriceOn(changes, 'a', '2026-12-09', 15000)).toBe(16000)
    expect(basePriceOn(changes, 'a', '2026-12-10', 15000)).toBe(17000)
    expect(basePriceOn(changes, 'a', '2027-06-01', 15000)).toBe(17000)
  })
  it('urutan baris tidak berpengaruh dan menu lain tidak ikut', () => {
    expect(basePriceOn([...changes].reverse(), 'a', '2026-12-10', 15000)).toBe(17000)
    expect(basePriceOn(changes, 'c', '2026-12-10', 1)).toBe(1)
  })
})

describe('harga outlet', () => {
  const changes = [outlet('a', 'o1', 12000, '2026-12-05'), outlet('a', 'o1', null, '2026-12-20'), outlet('a', 'o2', 5, '2026-12-05')]
  it('tanpa jadwal memakai harga awal outlet, termasuk kosong', () => {
    expect(outletPriceOn(changes, 'a', 'o1', '2026-12-04', 11000)).toBe(11000)
    expect(outletPriceOn([], 'a', 'o1', '2026-12-04', null)).toBeNull()
  })
  it('jadwal kosong berarti kembali ikut harga dasar, bukan harga awal outlet', () => {
    expect(outletPriceOn(changes, 'a', 'o1', '2026-12-05', 11000)).toBe(12000)
    expect(outletPriceOn(changes, 'a', 'o1', '2026-12-20', 11000)).toBeNull()
  })
  it('tiap outlet punya jadwalnya sendiri', () => expect(outletPriceOn(changes, 'a', 'o3', '2026-12-30', 7)).toBe(7))
})

describe('harga khusus kanal', () => {
  const changes = [special('a', 'gf', 24000, '2026-12-05'), special('a', 'gf', null, '2026-12-25')]
  it('mengikuti jadwal per kanal', () => {
    expect(specialPriceOn(changes, 'a', 'gf', '2026-12-04', 21000)).toBe(21000)
    expect(specialPriceOn(changes, 'a', 'gf', '2026-12-05', 21000)).toBe(24000)
    expect(specialPriceOn(changes, 'a', 'gf', '2026-12-25', 21000)).toBeNull()
    expect(specialPriceOn(changes, 'a', 'gr', '2026-12-25', null)).toBeNull()
  })
})

describe('jadwal yang akan datang', () => {
  it('hanya yang sesudah tanggal itu, paling dekat dulu', () => {
    const list = upcoming([base('a', 3, '2026-12-30'), base('a', 2, '2026-12-24'), base('a', 1, '2026-12-23')], '2026-12-23')
    expect(list.map(c => c.price)).toEqual([2, 3])
  })
})
