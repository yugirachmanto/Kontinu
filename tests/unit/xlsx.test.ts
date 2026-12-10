import { inflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { buildXlsx, columnName, crc32 } from '../../src/lib/xlsx'

/** Baca isi zip (stored) supaya isi lembar bisa diperiksa. */
function unzip(bytes: Uint8Array): Record<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const files: Record<string, string> = {}
  let at = 0
  while (view.getUint32(at, true) === 0x04034b50) {
    const method = view.getUint16(at + 8, true)
    const crc = view.getUint32(at + 14, true)
    const size = view.getUint32(at + 18, true)
    const nameLength = view.getUint16(at + 26, true)
    const name = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLength))
    const raw = bytes.subarray(at + 30 + nameLength, at + 30 + nameLength + size)
    const data = method === 0 ? raw : new Uint8Array(inflateRawSync(raw))
    expect(crc32(data)).toBe(crc)
    files[name] = new TextDecoder().decode(data)
    at += 30 + nameLength + size
  }
  return files
}

describe('xlsx', () => {
  it('crc32 dan nama kolom', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
    expect([0, 25, 26, 27, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA'])
  })

  it('angka tetap angka, teks di-escape, baris total tebal', () => {
    const files = unzip(
      buildXlsx({
        name: 'Penjualan Harian',
        title: ['Penjualan Harian', 'Kopi & <Teh>'],
        header: ['Tanggal', 'Revenue Net'],
        rows: [['10 Des 2026', 45000]],
        total: ['Total', 45000],
      }),
    )
    expect(Object.keys(files)).toContain('xl/worksheets/sheet1.xml')
    const sheet = files['xl/worksheets/sheet1.xml']!
    expect(sheet).toContain('<c r="B5" s="2"><v>45000</v></c>')
    expect(sheet).toContain('<c r="B6" s="3"><v>45000</v></c>')
    expect(sheet).toContain('Kopi &amp; &lt;Teh&gt;')
    expect(sheet).toContain('ySplit="4"')
    expect(files['xl/workbook.xml']).toContain('name="Penjualan Harian"')
  })
})
