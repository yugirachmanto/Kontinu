import { describe, expect, it } from 'vitest'
import { bomHeader, cellDate, priceHeader, readBomRows, readPriceRows } from '../../src/lib/cost-import'

describe('tanggal dari Excel', () => {
  it('mengenali beberapa penulisan', () => {
    expect(cellDate('2026-12-01')).toBe('2026-12-01')
    expect(cellDate('01-12-2026')).toBe('2026-12-01')
    expect(cellDate('1/12/2026')).toBe('2026-12-01')
    expect(cellDate(46357)).toBe('2026-12-01')
    expect(cellDate('')).toBeNull()
    expect(cellDate('kemarin')).toBe('invalid')
    expect(cellDate('31-02-2026')).toBe('invalid')
  })
})

describe('impor Harga Awal', () => {
  const head = [...priceHeader]
  it('membaca baris berharga dan melewati yang kosong', () => {
    const r = readPriceRows([['Templat'], head, ['KOP-01', 'Biji Kopi', 'KG', '250.000', '01-12-2026'], ['SUS-01', 'Susu', 'LITER', null, null]])
    expect(r.problems).toEqual([])
    expect(r.skipped).toBe(1)
    expect(r.rows).toEqual([{ code: 'KOP-01', uom: 'KG', price: 250000, starts: '2026-12-01', line: 3 }])
  })
  it('melaporkan masalah per baris', () => {
    const r = readPriceRows([head, ['', 'x', 'KG', 100, null], ['A', 'x', 'KG', 'abc', null], ['B', 'x', 'KG', 5, 'besok']])
    expect(r.problems).toEqual([
      'Baris 2: Kode Item kosong.',
      'Baris 3: Harga harus angka lebih dari nol.',
      'Baris 4: Mulai Berlaku tidak dikenal. Tulis seperti 2026-12-01 atau 01-12-2026.',
    ])
  })
  it('tanpa kolom Kode Item', () => {
    expect(readPriceRows([['a', 'b']]).problems[0]).toMatch(/Kode Item/)
  })
})

describe('impor BoM', () => {
  const head = [...bomHeader]
  it('mengelompokkan bahan per menu', () => {
    const r = readBomRows([
      head,
      ['Latte', 'Produksi', 'KOP-01', null, 18],
      [null, null, 'SUS-01', null, '150'],
      ['Air Mineral', 'Siap Jual', 'AIR-01', null, 1],
      ['Menu Kosong', null, null, null, null],
    ])
    expect(r.problems).toEqual([])
    expect(r.skipped).toBe(1)
    expect(r.menus).toEqual([
      { menu: 'Latte', kind: 'produced', lines: [{ item: 'KOP-01', qty: 18, line: 2 }, { item: 'SUS-01', qty: 150, line: 3 }] },
      { menu: 'Air Mineral', kind: 'ready', lines: [{ item: 'AIR-01', qty: 1, line: 4 }] },
    ])
  })
  it('Paket memakai menu komponen', () => {
    const r = readBomRows([head, ['Paket Hemat', 'Paket', null, 'Latte', 1]])
    expect(r.menus[0]!.lines).toEqual([{ menu: 'Latte', qty: 1, line: 2 }])
  })
  it('bahan yang sama dua kali', () => {
    const r = readBomRows([head, ['Latte', null, 'KOP-01', null, 5], ['Latte', null, 'kop-01', null, 2]])
    expect(r.problems).toEqual(['Baris 3: kop-01 sudah ditulis di baris 2 untuk menu Latte. Gabungkan takarannya.'])
  })
  it('melaporkan jenis salah, takaran nol, dan bahan ganda', () => {
    const r = readBomRows([head, ['Latte', 'Aneh', 'KOP-01', null, 0], ['Latte', null, 'KOP-01', null, 5], ['Latte', null, 'KOP-01', 'Teh', 2]])
    expect(r.problems).toEqual([
      'Baris 2: Jenis Aneh tidak dikenal. Pilih Produksi, Siap Jual, atau Paket.',
      'Baris 2: Takaran harus angka lebih dari nol.',
      'Baris 4: isi Kode Item atau Menu Komponen, jangan keduanya.',
    ])
  })
})
