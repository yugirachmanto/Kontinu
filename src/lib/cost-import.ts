import { cellNumber, cellText, normalize } from './items'
import type { MenuKind } from './bom'
import type { ReadCell } from './xlsx-read'

// Impor Harga Awal dan BoM dari Excel (tahap I3a). Dibaca di browser; database memeriksa ulang.

export const priceHeader = ['Kode Item', 'Nama Item', 'Satuan', 'Harga', 'Mulai Berlaku'] as const
export const priceGuide = [
  'Templat Harga Awal Kontinu',
  'Satu baris = satu harga. Kode Item dan Satuan harus sudah ada; Nama Item hanya untuk membantu Anda dan tidak dibaca.',
  'Harga per Satuan yang ditulis (boleh satuan beli). Baris tanpa Harga dilewati. Item yang langsung dibebankan tidak perlu harga.',
  'Mulai Berlaku boleh kosong (hari bisnis berjalan) atau tanggal mundur, misalnya 2026-12-01 atau 01-12-2026.',
]

export const bomHeader = ['Menu', 'Jenis', 'Kode Item', 'Menu Komponen', 'Takaran'] as const
export const bomGuide = [
  'Templat BoM Kontinu',
  'Satu baris = satu bahan pada satu menu. Tulis nama menu di tiap barisnya, atau cukup di baris pertama saat bahannya berurutan.',
  'Jenis: Produksi, Siap Jual, atau Paket (kosong = Produksi). Takaran dalam satuan stok item.',
  'Isi Kode Item untuk bahan. Menu Komponen hanya untuk Paket. BoM masuk sebagai draf; disetujui di layar BoM atau sekaligus setelah impor.',
]

export interface PriceRow {
  code: string
  uom: string
  price: number
  starts: string | null
  line: number
}

export interface BomMenu {
  menu: string
  kind: MenuKind
  lines: { item?: string; menu?: string; qty: number; line: number }[]
}

const kindOf: Record<string, MenuKind> = {
  produksi: 'produced',
  'siap jual': 'ready',
  'siap jual (rtd)': 'ready',
  rtd: 'ready',
  paket: 'bundle',
}

/** Tanggal dari sel Excel: angka seri, 2026-12-01, atau 01-12-2026 / 01/12/2026. */
export function cellDate(value: ReadCell | undefined): string | null | 'invalid' {
  const text = cellText(value)
  if (text === '') return null
  let year: number, month: number, day: number
  if (typeof value === 'number') {
    if (value < 20000 || value > 80000) return 'invalid'
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86_400_000)
    year = d.getUTCFullYear()
    month = d.getUTCMonth() + 1
    day = d.getUTCDate()
  } else {
    const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text)
    const local = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text)
    if (iso) [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])] as [number, number, number]
    else if (local) [day, month, year] = [Number(local[1]), Number(local[2]), Number(local[3])] as [number, number, number]
    else return 'invalid'
  }
  const probe = new Date(Date.UTC(year, month - 1, day))
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return 'invalid'
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function header(rows: ReadCell[][], first: string) {
  const at = rows.findIndex(r => r.some(c => normalize(cellText(c)) === normalize(first)))
  if (at < 0) return null
  const names = rows[at]!.map(c => normalize(cellText(c)))
  return { at, col: (name: string) => names.indexOf(normalize(name)) }
}

export function readPriceRows(rows: ReadCell[][]): { rows: PriceRow[]; problems: string[]; skipped: number } {
  const h = header(rows, 'Kode Item')
  if (!h) return { rows: [], problems: ['Kolom "Kode Item" tidak ditemukan. Pakai templat dari halaman ini.'], skipped: 0 }
  const at = { code: h.col('Kode Item'), uom: h.col('Satuan'), price: h.col('Harga'), starts: h.col('Mulai Berlaku') }
  if (at.uom < 0 || at.price < 0)
    return { rows: [], problems: ['Kolom Satuan atau Harga tidak ditemukan. Pakai templat dari halaman ini.'], skipped: 0 }
  const out: PriceRow[] = []
  const problems: string[] = []
  let skipped = 0
  const seen = new Map<string, number>()
  rows.slice(h.at + 1).forEach((row, i) => {
    const line = h.at + i + 2
    if (!row.some(c => cellText(c) !== '')) return
    const code = cellText(row[at.code])
    const uom = cellText(row[at.uom])
    const price = cellNumber(row[at.price])
    if (price === null) {
      skipped++
      return
    }
    if (!code) problems.push(`Baris ${line}: Kode Item kosong.`)
    if (!uom) problems.push(`Baris ${line}: Satuan kosong.`)
    if (price === 'invalid' || price <= 0) {
      problems.push(`Baris ${line}: Harga harus angka lebih dari nol.`)
      return
    }
    const starts = at.starts < 0 ? null : cellDate(row[at.starts])
    if (starts === 'invalid') {
      problems.push(`Baris ${line}: Mulai Berlaku tidak dikenal. Tulis seperti 2026-12-01 atau 01-12-2026.`)
      return
    }
    const key = `${code.toUpperCase()}|${normalize(uom)}|${starts ?? ''}`
    const dup = seen.get(key)
    if (dup) problems.push(`Baris ${line}: harga untuk ${code} (${uom}) pada tanggal yang sama sudah ada di baris ${dup}.`)
    else seen.set(key, line)
    out.push({ code, uom, price, starts, line })
  })
  if (out.length === 0 && problems.length === 0) problems.push('Tidak ada baris dengan Harga. Isi kolom Harga lalu unggah lagi.')
  return { rows: out, problems, skipped }
}

export function readBomRows(rows: ReadCell[][]): { menus: BomMenu[]; problems: string[]; skipped: number } {
  const h = header(rows, 'Menu')
  if (!h) return { menus: [], problems: ['Kolom "Menu" tidak ditemukan. Pakai templat dari halaman ini.'], skipped: 0 }
  const at = { menu: h.col('Menu'), kind: h.col('Jenis'), item: h.col('Kode Item'), component: h.col('Menu Komponen'), qty: h.col('Takaran') }
  if (at.qty < 0 || (at.item < 0 && at.component < 0)) {
    return { menus: [], problems: ['Kolom Kode Item atau Takaran tidak ditemukan. Pakai templat dari halaman ini.'], skipped: 0 }
  }
  const byName = new Map<string, BomMenu>()
  const order: BomMenu[] = []
  const problems: string[] = []
  let skipped = 0
  let current: BomMenu | null = null
  rows.slice(h.at + 1).forEach((row, i) => {
    const line = h.at + i + 2
    if (!row.some(c => cellText(c) !== '')) return
    const name = cellText(row[at.menu])
    const kindText = at.kind < 0 ? '' : cellText(row[at.kind])
    const item = at.item < 0 ? '' : cellText(row[at.item])
    const component = at.component < 0 ? '' : cellText(row[at.component])
    const qty = cellNumber(row[at.qty])
    if (name) {
      const key = normalize(name)
      let menu = byName.get(key)
      if (!menu) {
        menu = { menu: name, kind: 'produced', lines: [] }
        byName.set(key, menu)
        order.push(menu)
      }
      if (kindText) {
        const kind = kindOf[normalize(kindText)]
        if (!kind) problems.push(`Baris ${line}: Jenis ${kindText} tidak dikenal. Pilih Produksi, Siap Jual, atau Paket.`)
        else menu.kind = kind
      }
      current = menu
    }
    if (!item && !component && qty === null) {
      skipped++
      return
    }
    if (!current) {
      problems.push(`Baris ${line}: nama Menu kosong.`)
      return
    }
    if (item && component) problems.push(`Baris ${line}: isi Kode Item atau Menu Komponen, jangan keduanya.`)
    else if (!item && !component) problems.push(`Baris ${line}: Kode Item kosong.`)
    if (qty === null || qty === 'invalid' || qty <= 0) {
      problems.push(`Baris ${line}: Takaran harus angka lebih dari nol.`)
      return
    }
    if (item && component) return
    const dup = current.lines.find(l => (item ? l.item?.toUpperCase() === item.toUpperCase() : normalize(l.menu ?? '') === normalize(component)))
    if (dup) problems.push(`Baris ${line}: ${item || component} sudah ditulis di baris ${dup.line} untuk menu ${current.menu}. Gabungkan takarannya.`)
    current.lines.push(item ? { item, qty, line } : { menu: component, qty, line })
  })
  const menus = order.filter(m => m.lines.length > 0)
  if (menus.length === 0 && problems.length === 0) problems.push('Tidak ada bahan yang terisi. Isi Kode Item dan Takaran lalu unggah lagi.')
  return { menus, problems, skipped }
}
