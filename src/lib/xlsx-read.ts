/**
 * Membaca lembar pertama berkas Excel (.xlsx) menjadi baris teks, tanpa pustaka tambahan.
 * Berkas .xlsx adalah zip berisi XML; isi terkompres dibuka dengan DecompressionStream
 * (tersedia di browser modern dan Node). Dipakai di browser, jadi berkasnya tidak diunggah.
 */

export type ReadCell = string | number | boolean | null

interface Entry {
  name: string
  method: number
  compressed: Uint8Array
}

function entries(bytes: Uint8Array): Entry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // Akhir direktori pusat: cari dari belakang (komentar zip boleh ada).
  let end = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65_535); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end < 0) throw new Error('Berkas bukan Excel (.xlsx).')
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  const decoder = new TextDecoder()
  const list: Entry[] = []
  for (let n = 0; n < count; n++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('Berkas Excel rusak.')
    const method = view.getUint16(at + 10, true)
    const size = view.getUint32(at + 20, true)
    const nameLength = view.getUint16(at + 28, true)
    const extraLength = view.getUint16(at + 30, true)
    const commentLength = view.getUint16(at + 32, true)
    const local = view.getUint32(at + 42, true)
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength))
    const dataAt = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    list.push({ name, method, compressed: bytes.subarray(dataAt, dataAt + size) })
    at += 46 + nameLength + extraLength + commentLength
  }
  return list
}

async function inflate(entry: Entry): Promise<string> {
  if (entry.method === 0) return new TextDecoder().decode(entry.compressed)
  if (entry.method !== 8) throw new Error('Berkas Excel memakai kompresi yang tidak dikenal.')
  const stream = new Blob([entry.compressed as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return await new Response(stream).text()
}

const unescapeXml = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')

/** Semua teks <t> di dalam satu potongan XML (teks kaya terdiri dari beberapa <r><t>). */
const texts = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => unescapeXml(m[1]!)).join('')

/** Nomor kolom dari referensi sel, misalnya "C12" menjadi 2. */
export function columnIndex(ref: string): number {
  let n = 0
  for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.toUpperCase().charCodeAt(0) - 64)
  return n - 1
}

/** Isi XML lembar menjadi baris; baris kosong di tengah tetap ada agar nomor baris sesuai Excel. */
export function parseSheet(sheetXml: string, shared: string[]): ReadCell[][] {
  const rows: ReadCell[][] = []
  for (const row of sheetXml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const number = Number(/\br="(\d+)"/.exec(row[1] ?? '')?.[1] ?? rows.length + 1)
    const cells: ReadCell[] = []
    for (const c of (row[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1] ?? ''
      const body = c[2] ?? ''
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1]
      const index = ref ? columnIndex(ref) : cells.length
      const type = /\bt="(\w+)"/.exec(attrs)?.[1]
      const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1]
      let value: ReadCell = null
      if (type === 's') value = raw === undefined ? null : (shared[Number(raw)] ?? null)
      else if (type === 'inlineStr') value = texts(body)
      else if (type === 'str') value = raw === undefined ? null : unescapeXml(raw)
      else if (type === 'b') value = raw === '1'
      else if (raw !== undefined) value = Number(raw)
      while (cells.length < index) cells.push(null)
      cells[index] = value
    }
    while (rows.length < number - 1) rows.push([])
    rows[number - 1] = cells
  }
  return rows
}

export async function readXlsx(bytes: Uint8Array): Promise<ReadCell[][]> {
  const list = entries(bytes)
  const byName = new Map(list.map(e => [e.name.replace(/^\//, ''), e]))
  // Lembar pertama menurut workbook.xml, bukan menurut nama berkas.
  let sheetPath = 'xl/worksheets/sheet1.xml'
  const workbook = byName.get('xl/workbook.xml')
  const rels = byName.get('xl/_rels/workbook.xml.rels')
  if (workbook && rels) {
    const firstId = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(await inflate(workbook))?.[1]
    const relsXml = await inflate(rels)
    const target = firstId ? new RegExp(`<Relationship\\b[^>]*\\bId="${firstId}"[^>]*\\bTarget="([^"]+)"`).exec(relsXml)?.[1] : undefined
    const target2 = firstId && !target ? new RegExp(`<Relationship\\b[^>]*\\bTarget="([^"]+)"[^>]*\\bId="${firstId}"`).exec(relsXml)?.[1] : undefined
    const found = target ?? target2
    if (found) sheetPath = found.startsWith('/') ? found.slice(1) : `xl/${found}`
  }
  const sheet = byName.get(sheetPath)
  if (!sheet) throw new Error('Lembar pertama tidak ditemukan di berkas Excel.')
  const sharedEntry = byName.get('xl/sharedStrings.xml')
  const shared = sharedEntry ? [...(await inflate(sharedEntry)).matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => texts(m[1]!)) : []
  return parseSheet(await inflate(sheet), shared)
}
