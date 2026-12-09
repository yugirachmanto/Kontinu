import { describe, expect, it } from 'vitest'
import { renderEscPos, renderPlainText, newDocument } from '../../src/lib/printing/escpos'
import { logoSize, rasterBytes, toRaster } from '../../src/lib/printing/logo'

/** Piksel RGBA dari pola: '#' hitam, '.' putih, ' ' transparan. */
function pixels(rows: string[]) {
  const width = rows[0]!.length
  const data: number[] = []
  for (const r of rows) for (const c of r) data.push(...(c === '#' ? [0, 0, 0, 255] : c === '.' ? [255, 255, 255, 255] : [0, 0, 0, 0]))
  return { width, height: rows.length, data }
}

describe('logo struk', () => {
  it('hitam jadi bit 1 dari kiri; putih dan transparan jadi 0', () => {
    const image = toRaster(pixels(['#.......' + '       #', '########' + '........']))
    expect(image).toMatchObject({ width: 16, height: 2 })
    expect([...rasterBytes(image)]).toEqual([0x80, 0x01, 0xff, 0x00])
  })

  it('ambang menentukan abu-abu jadi hitam atau putih', () => {
    const gray = { width: 8, height: 1, data: Array(8).fill([150, 150, 150, 255]).flat() }
    expect([...rasterBytes(toRaster(gray, 128))]).toEqual([0x00])
    expect([...rasterBytes(toRaster(gray, 200))]).toEqual([0xff])
    // Dengan dither, abu-abu jadi campuran titik.
    const mixed = rasterBytes(toRaster({ width: 8, height: 8, data: Array(64).fill([128, 128, 128, 255]).flat() }, 128, true))
    const black = [...mixed].reduce((n, b) => n + b.toString(2).split('1').length - 1, 0)
    expect(black).toBeGreaterThan(16)
    expect(black).toBeLessThan(48)
  })

  it('balik warna: terang jadi hitam, transparan tetap putih', () => {
    const image = toRaster(pixels(['#.......', '        ']), 128, false, true)
    expect([...rasterBytes(image)]).toEqual([0x7f, 0x00])
  })

  it('ukuran: kelipatan 8, tinggi paling 240, perbandingan tetap', () => {
    expect(logoSize(1000, 500)).toEqual({ width: 256, height: 128 })
    expect(logoSize(100, 1000)).toEqual({ width: 24, height: 240 })
    expect(logoSize(1000, 10, 1000)).toEqual({ width: 384, height: 4 })
  })

  it('dicetak di tengah dengan GS v 0; pratinjau teks menandai letaknya', () => {
    const doc = newDocument()
    doc.ops.push({ t: 'image', image: toRaster(pixels(['########'])) })
    const bytes = [...renderEscPos(doc)]
    const at = bytes.findIndex((b, i) => b === 0x1d && bytes[i + 1] === 0x76 && bytes[i + 2] === 0x30)
    expect(bytes.slice(at - 3, at)).toEqual([0x1b, 0x61, 1])
    expect(bytes.slice(at, at + 9)).toEqual([0x1d, 0x76, 0x30, 0, 1, 0, 1, 0, 0xff])
    expect(renderPlainText(doc)).toContain('[Logo]')
  })

  it('gambar lebih dari 128 baris dipecah', () => {
    const tall = toRaster({ width: 8, height: 200, data: Array(1600).fill([0, 0, 0, 255]).flat() })
    const doc = newDocument()
    doc.ops.push({ t: 'image', image: tall })
    const bytes = [...renderEscPos(doc)]
    const starts = bytes.flatMap((b, i) => (b === 0x1d && bytes[i + 1] === 0x76 ? [i] : []))
    expect(starts).toHaveLength(2)
    expect(bytes.slice(starts[1]! + 6, starts[1]! + 8)).toEqual([72, 0])
  })
})
