import { describe, expect, it } from 'vitest'
import { newDocument, pairLine, rawbtUrl, renderEscPos, renderPlainText, withPaper, wrap } from '../../src/lib/printing/escpos'
import { sampleKitchenTicket, sampleReceipt } from '../../src/lib/printing/samples'

const bytesOf = (url: string) =>
  Uint8Array.from(atob(url.slice(url.indexOf('base64,') + 7).split('#')[0]!), c => c.charCodeAt(0))

describe('tata letak 58 mm', () => {
  it('baris dua kolom tepat 32 karakter dan harga di ujung kanan', () => {
    const line = pairLine('Nasi Goreng x2', '50.000', 32)
    expect(line).toHaveLength(32)
    expect(line.endsWith('50.000')).toBe(true)
  })

  it('nama panjang dipotong, harga tetap utuh', () => {
    const line = pairLine('Menu dengan nama yang sangat panjang sekali', '125.000', 32)
    expect(line).toHaveLength(32)
    expect(line.endsWith('125.000')).toBe(true)
  })

  it('teks panjang dipecah per kata tanpa melebihi lebar', () => {
    for (const l of wrap('Terima kasih sudah berkunjung ke outlet kami hari ini', 32)) expect(l.length).toBeLessThanOrEqual(32)
  })

  it('teks besar memakai setengah lebar', () => {
    const doc = newDocument()
    doc.ops.push({ t: 'text', text: 'ANTREAN NOMOR 125 BESAR', large: true })
    for (const l of renderPlainText(doc).trimEnd().split('\n')) expect(l.length).toBeLessThanOrEqual(16)
  })

  it('huruf di luar ASCII dibuang atau diturunkan', () => {
    const doc = newDocument()
    doc.ops.push({ t: 'text', text: 'Café “spesial” · enak' })
    expect(renderPlainText(doc)).toBe('Cafe spesial enak\n')
  })

  it('contoh struk dan tiket tidak melebihi 32 karakter per baris', () => {
    for (const doc of [sampleReceipt(), sampleKitchenTicket('UJI #1')]) {
      for (const l of renderPlainText(doc).split('\n')) expect(l.length).toBeLessThanOrEqual(32)
    }
  })
})

describe('ESC/POS', () => {
  it('diawali init dan diakhiri potong parsial', () => {
    const b = renderEscPos(sampleReceipt())
    expect(Array.from(b.slice(0, 2))).toEqual([0x1b, 0x40])
    expect(Array.from(b.slice(-4))).toEqual([0x1d, 0x56, 0x42, 0x00])
  })

  it('teks besar dinyalakan lalu dimatikan lagi', () => {
    const b = Array.from(renderEscPos(sampleKitchenTicket('UJI #7')))
    const on = b.findIndex((v, i) => v === 0x1d && b[i + 1] === 0x21 && b[i + 2] === 0x11)
    const off = b.findIndex((v, i) => i > on && v === 0x1d && b[i + 1] === 0x21 && b[i + 2] === 0x00)
    expect(on).toBeGreaterThan(-1)
    expect(off).toBeGreaterThan(on)
  })

  it('struk memuat perintah QR', () => {
    const b = renderEscPos(sampleReceipt())
    expect(b.some((v, i) => v === 0x1d && b[i + 1] === 0x28 && b[i + 2] === 0x6b)).toBe(true)
  })
})

describe('tautan RawBT', () => {
  it('beberapa cetakan digabung berurutan dalam satu tautan', () => {
    const receipt = sampleReceipt(new Date(0))
    const ticket = sampleKitchenTicket('UJI #1', new Date(0))
    const url = rawbtUrl([receipt, ticket])
    expect(url.startsWith('rawbt:base64,')).toBe(true)
    const a = renderEscPos(receipt)
    const b = renderEscPos(ticket)
    expect(Array.from(bytesOf(url))).toEqual([...a, ...b])
  })

  it('bentuk intent membawa data yang sama', () => {
    const doc = sampleKitchenTicket('UJI #2', new Date(0))
    const url = rawbtUrl([doc], 'intent')
    expect(url.startsWith('intent:base64,')).toBe(true)
    expect(url.endsWith('#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;')).toBe(true)
    expect(Array.from(bytesOf(url))).toEqual(Array.from(renderEscPos(doc)))
  })
})

describe('lebar kertas', () => {
  it('dokumen yang sama disusun 32 karakter di 58 mm dan 48 di 80 mm', () => {
    const doc = newDocument()
    doc.ops.push({ t: 'rule' }, { t: 'pair', left: 'TOTAL', right: 'Rp10.000' })
    for (const [mm, width] of [[58, 32], [80, 48]] as const) {
      const lines = renderPlainText(withPaper(doc, mm)).trimEnd().split('\n')
      expect(lines.map(l => l.length)).toEqual([width, width])
    }
    expect(doc.columns).toBe(32)
  })
})
