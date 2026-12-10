/**
 * Berkas Excel (.xlsx) satu lembar, tanpa pustaka tambahan. Excel membaca CSV dengan pemisah
 * sesuai pengaturan wilayah (Indonesia memakai titik koma), jadi .xlsx lebih aman untuk dibuka di mana saja.
 * Angka disimpan sebagai angka dengan format ribuan, supaya bisa langsung dijumlah.
 */

export type Cell = string | number | null
export interface Sheet {
  name: string
  /** Baris judul di atas tabel, misalnya nama laporan dan periode. */
  title: string[]
  header: string[]
  rows: Cell[][]
  /** Baris total di bawah tabel, ditebalkan. */
  total?: Cell[]
  /** Indeks baris di rows yang ditebalkan (judul dan kepala tabel berikutnya). */
  boldRows?: number[]
  /** Judul yang baris terakhirnya nama tabel: tanpa baris kosong sebelum kepala tabel. */
  titleGap?: boolean
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const b of bytes) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** Arsip zip tanpa kompresi (stored); cukup untuk berkas laporan yang kecil. */
function zip(files: { name: string; data: Uint8Array }[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder()
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const file of files) {
    const name = encoder.encode(file.name)
    const crc = crc32(file.data)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true)
    local.setUint16(6, 0x0800, true) // nama berkas UTF-8
    local.setUint32(14, crc, true)
    local.setUint32(18, file.data.length, true)
    local.setUint32(22, file.data.length, true)
    local.setUint16(26, name.length, true)
    parts.push(new Uint8Array(local.buffer), name, file.data)

    const entry = new DataView(new ArrayBuffer(46))
    entry.setUint32(0, 0x02014b50, true)
    entry.setUint16(4, 20, true)
    entry.setUint16(6, 20, true)
    entry.setUint16(8, 0x0800, true)
    entry.setUint32(16, crc, true)
    entry.setUint32(20, file.data.length, true)
    entry.setUint32(24, file.data.length, true)
    entry.setUint16(28, name.length, true)
    entry.setUint32(42, offset, true)
    central.push(new Uint8Array(entry.buffer), name)
    offset += 30 + name.length + file.data.length
  }
  const centralSize = central.reduce((sum, p) => sum + p.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, centralSize, true)
  end.setUint32(16, offset, true)
  const all = [...parts, ...central, new Uint8Array(end.buffer)]
  const out = new Uint8Array(all.reduce((sum, p) => sum + p.length, 0))
  let at = 0
  for (const p of all) {
    out.set(p, at)
    at += p.length
  }
  return out
}

const escape = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Karakter kendali tidak sah di XML.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')

export function columnName(index: number): string {
  let name = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name
  return name
}

// Gaya: 0 biasa, 1 tebal, 2 angka ribuan, 3 angka ribuan tebal.
function cell(value: Cell, ref: string, bold: boolean): string {
  if (value === null || value === '') return ''
  if (typeof value === 'number') return `<c r="${ref}" s="${bold ? 3 : 2}"><v>${value}</v></c>`
  return `<c r="${ref}" t="inlineStr"${bold ? ' s="1"' : ''}><is><t xml:space="preserve">${escape(value)}</t></is></c>`
}

export function buildXlsx(sheet: Sheet): Uint8Array<ArrayBuffer> {
  const lines: { cells: Cell[]; bold: boolean }[] = [
    ...sheet.title.map((t, i) => ({ cells: [t], bold: i === 0 })),
    ...(sheet.title.length && sheet.titleGap !== false ? [{ cells: [], bold: false }] : []),
    { cells: sheet.header, bold: true },
    ...sheet.rows.map((r, i) => ({ cells: r, bold: sheet.boldRows?.includes(i) ?? false })),
    ...(sheet.total ? [{ cells: sheet.total, bold: true }] : []),
  ]
  const rowsXml = lines
    .map((line, r) => `<row r="${r + 1}">${line.cells.map((v, c) => cell(v, `${columnName(c)}${r + 1}`, line.bold)).join('')}</row>`)
    .join('')
  const widths = sheet.header.map((h, c) => {
    const longest = Math.max(h.length, ...[...sheet.rows, sheet.total ?? []].map(r => String(r[c] ?? '').length + (typeof r[c] === 'number' ? 4 : 0)))
    return `<col min="${c + 1}" max="${c + 1}" width="${Math.min(48, Math.max(10, longest + 2))}" customWidth="1"/>`
  })
  const headerRow = sheet.title.length + (sheet.title.length && sheet.titleGap !== false ? 1 : 0) + 1
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
  const files: Record<string, string> = {
    '[Content_Types].xml': `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    '_rels/.rels': `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${xml}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${escape(sheet.name.slice(0, 31))}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `${xml}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="3" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    'xl/worksheets/sheet1.xml': `${xml}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.join('')}</cols><sheetData>${rowsXml}</sheetData></worksheet>`,
  }
  const encoder = new TextEncoder()
  return zip(Object.entries(files).map(([name, text]) => ({ name, data: encoder.encode(text) })))
}
