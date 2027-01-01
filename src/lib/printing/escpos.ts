/**
 * Cetakan (struk, tiket dapur) sebagai dokumen netral: daftar operasi. Dari satu dokumen dibuat
 * byte ESC/POS untuk printer thermal 58 mm dan teks polos untuk pratinjau atau cetak browser.
 * Logika tata letak hanya di sini; driver (RawBT, browser) hanya mengirim hasilnya.
 * Diadaptasi dari modul cetak Agranusa.
 */

/** Printer 58 mm, font A: 32 karakter per baris. */
export const COLUMNS_58MM = 32
export const COLUMNS_80MM = 48

/** Lebar kertas printer thermal. */
export type PaperMm = 58 | 80
export const asPaper = (value: unknown): PaperMm => (Number(value) === 80 ? 80 : 58)
/** Lebar cetak dalam titik, untuk ukuran gambar. */
export const paperDots = (mm: PaperMm) => (mm === 80 ? 576 : 384)

export type PrintOp =
  /** large = lebar dan tinggi dua kali lipat, untuk nomor antrean atau meja di tiket dapur. */
  | { t: 'text'; text: string; bold?: boolean; align?: 'left' | 'center' | 'right'; large?: boolean }
  | { t: 'pair'; left: string; right: string; bold?: boolean }
  | { t: 'rule'; char?: '-' | '=' }
  | { t: 'qr'; data: string; size?: number }
  /** Gambar hitam-putih siap cetak (lihat printing/logo), dicetak di tengah. */
  | { t: 'image'; image: RasterImage }
  | { t: 'feed'; lines: number }

/** 1 bit per titik (1 = hitam), baris demi baris, bit tertinggi di kiri; lebar kelipatan 8. */
export interface RasterImage {
  width: number
  height: number
  /** base64 dari width / 8 * height byte. */
  data: string
}

export interface PrintDocument {
  columns: number
  ops: PrintOp[]
}

export function newDocument(columns = COLUMNS_58MM): PrintDocument {
  return { columns, ops: [] }
}

/** Hanya ASCII yang bisa dicetak: huruf beraksen diturunkan, sisanya dibuang agar printer tidak mencetak sampah. */
export function ascii(s: string): string {
  return s.normalize('NFKD').replace(/[^\x20-\x7e\n]/g, '')
}

/** Memecah per kata agar tidak melebihi lebar; kata yang terlalu panjang dipotong. */
/** Dokumen yang sama, disusun untuk lebar kertas printer tujuannya. */
export const withPaper = (doc: PrintDocument, mm: PaperMm): PrintDocument => ({ ...doc, columns: mm === 80 ? COLUMNS_80MM : COLUMNS_58MM })

export function wrap(text: string, width: number): string[] {
  const out: string[] = []
  for (const raw of ascii(text).split('\n')) {
    let line = ''
    for (const word of raw.split(' ')) {
      if (!word) continue
      const w = word.length > width ? word.slice(0, width) : word
      if (!line) line = w
      else if (line.length + 1 + w.length <= width) line += ' ' + w
      else {
        out.push(line)
        line = w
      }
    }
    out.push(line)
  }
  return out
}

/** Kiri dan kanan dalam satu baris; kanan (harga) tidak pernah terpotong. */
export function pairLine(left: string, right: string, width: number): string {
  const l = ascii(left)
  const r = ascii(right)
  const space = width - r.length
  if (space < 2) return (l.slice(0, Math.max(0, width - r.length - 1)) + ' ' + r).slice(-width)
  return (l.length > space - 1 ? l.slice(0, space - 1) : l).padEnd(space) + r
}

function placed(line: string, width: number, align: 'left' | 'center' | 'right' = 'left') {
  if (align === 'center') return line.padStart(Math.floor((width + line.length) / 2))
  if (align === 'right') return line.padStart(width)
  return line
}

/** Teks polos untuk pratinjau dan cetak browser. Teks besar memakai setengah lebar, seperti di printer. */
export function renderPlainText(doc: PrintDocument): string {
  const lines: string[] = []
  for (const op of doc.ops) {
    switch (op.t) {
      case 'text': {
        const width = op.large ? Math.floor(doc.columns / 2) : doc.columns
        for (const l of wrap(op.text, width)) lines.push(placed(l, width, op.align))
        break
      }
      case 'pair':
        lines.push(pairLine(op.left, op.right, doc.columns))
        break
      case 'rule':
        lines.push((op.char ?? '-').repeat(doc.columns))
        break
      case 'qr':
        lines.push(`[QR] ${ascii(op.data)}`)
        break
      case 'image':
        lines.push(placed('[Logo]', doc.columns, 'center'))
        break
      case 'feed':
        for (let i = 0; i < op.lines; i++) lines.push('')
        break
    }
  }
  return lines.join('\n') + '\n'
}

const ESC = 0x1b
const GS = 0x1d

/** QR bawaan ESC/POS (GS ( k), model 2, koreksi M. Tidak semua printer mendukungnya; diuji di H10. */
function qrBytes(data: string, size: number): number[] {
  const payload = Array.from(new TextEncoder().encode(ascii(data)))
  const len = payload.length + 3
  return [
    GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00,
    GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, Math.min(Math.max(size, 1), 16),
    GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31,
    GS, 0x28, 0x6b, len & 0xff, (len >> 8) & 0xff, 0x31, 0x50, 0x30, ...payload,
    GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30,
  ]
}

function fromBase64(data: string): number[] {
  const bin = atob(data)
  const out = new Array<number>(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** Gambar raster (GS v 0), dipecah per 128 baris karena sebagian printer membatasi tinggi satu perintah. */
function imageBytes(image: RasterImage): number[] {
  const all = fromBase64(image.data)
  const row = image.width / 8
  if (!Number.isInteger(row) || all.length !== row * image.height) return []
  const out: number[] = []
  for (let y = 0; y < image.height; y += 128) {
    const h = Math.min(128, image.height - y)
    out.push(GS, 0x76, 0x30, 0x00, row & 0xff, (row >> 8) & 0xff, h & 0xff, (h >> 8) & 0xff, ...all.slice(y * row, (y + h) * row))
  }
  return out
}

/** Byte ESC/POS siap kirim: init, isi, feed, lalu potong parsial. */
export function renderEscPos(doc: PrintDocument): Uint8Array {
  const out: number[] = [ESC, 0x40]
  const enc = (s: string) => Array.from(new TextEncoder().encode(s))
  const align = (a: 'left' | 'center' | 'right' = 'left') => [ESC, 0x61, a === 'center' ? 1 : a === 'right' ? 2 : 0]
  const bold = (on: boolean) => [ESC, 0x45, on ? 1 : 0]
  const large = (on: boolean) => [GS, 0x21, on ? 0x11 : 0x00]

  for (const op of doc.ops) {
    switch (op.t) {
      case 'text': {
        const width = op.large ? Math.floor(doc.columns / 2) : doc.columns
        out.push(...align(op.align), ...bold(!!op.bold), ...large(!!op.large))
        for (const l of wrap(op.text, width)) out.push(...enc(l), 0x0a)
        out.push(...large(false), ...bold(false), ...align('left'))
        break
      }
      case 'pair':
        out.push(...bold(!!op.bold), ...enc(pairLine(op.left, op.right, doc.columns)), 0x0a, ...bold(false))
        break
      case 'rule':
        out.push(...enc((op.char ?? '-').repeat(doc.columns)), 0x0a)
        break
      case 'qr':
        out.push(...align('center'), ...qrBytes(op.data, op.size ?? 6), 0x0a, ...align('left'))
        break
      case 'image':
        out.push(...align('center'), ...imageBytes(op.image), ...align('left'))
        break
      case 'feed':
        for (let i = 0; i < op.lines; i++) out.push(0x0a)
        break
    }
  }
  out.push(0x0a, 0x0a, 0x0a, GS, 0x56, 0x42, 0x00)
  return Uint8Array.from(out)
}

function toBase64(data: Uint8Array): string {
  let bin = ''
  for (const b of data) bin += String.fromCharCode(b)
  return btoa(bin)
}

/** Byte ESC/POS satu cetakan sebagai base64, untuk dikirim ke printer LAN. */
export function escPosBase64(doc: PrintDocument): string {
  return toBase64(renderEscPos(doc))
}

/** rawbt: dibuka langsung oleh RawBT; intent: adalah bentuk tautan aplikasi yang dianjurkan Chrome Android. */
export type RawbtLinkFormat = 'rawbt' | 'intent'

/**
 * Tautan RawBT untuk satu atau beberapa cetakan sekaligus (misalnya struk dan tiket dapur):
 * byte digabung berurutan, masing-masing diakhiri perintah potong.
 */
export function rawbtUrl(docs: readonly PrintDocument[], format: RawbtLinkFormat = 'rawbt'): string {
  const parts = docs.map(renderEscPos)
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    all.set(p, at)
    at += p.length
  }
  const data = `base64,${toBase64(all)}`
  return format === 'intent' ? `intent:${data}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;` : `rawbt:${data}`
}
