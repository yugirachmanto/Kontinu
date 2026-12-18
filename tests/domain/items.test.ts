import { describe, expect, it } from 'vitest'
import { defaultMapping, findUnknowns, matchUom, planImport, readItemRows, templateGuide, templateHeader, templateRows } from '../../src/lib/items'
import { buildXlsx } from '../../src/lib/xlsx'
import { columnIndex, parseSheet, readXlsx, type ReadCell } from '../../src/lib/xlsx-read'

const uoms = [
  { id: 'gram', name: 'gram' },
  { id: 'kg', name: 'kg' },
  { id: 'pcs', name: 'pcs' },
  { id: 'liter', name: 'liter' },
]
const categories = [
  { id: 'kering', name: 'Bahan Kering', parent_id: null },
  { id: 'beras', name: 'Beras & Tepung', parent_id: 'kering' },
  { id: 'protein', name: 'Protein', parent_id: null },
]

const header = [...templateHeader] as ReadCell[]

describe('baca Excel', () => {
  it('nomor kolom dari referensi sel', () => {
    expect(columnIndex('A1')).toBe(0)
    expect(columnIndex('Z9')).toBe(25)
    expect(columnIndex('AB12')).toBe(27)
  })

  it('teks bersama, teks langsung, angka, sel kosong di tengah', () => {
    const xml =
      '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Tiga &amp; empat</t></is></c></row>' +
      '<row r="3"><c r="B3"><v>5000</v></c><c r="C3" t="s"><v>1</v></c></row></sheetData>'
    expect(parseSheet(xml, ['Satu', 'Dua'])).toEqual([['Satu', null, 'Tiga & empat'], [], [null, 5000, 'Dua']])
  })

  it('berkas buatan Kontinu bisa dibaca kembali', async () => {
    const bytes = buildXlsx({ name: 'Item', title: [...templateGuide], header: [...templateHeader], rows: [['BRS-01', 'Beras', 'Bahan Kering', '', 'gram', 'sak', 5000, 'Ya', 'Ya']] })
    const rows = await readXlsx(bytes)
    const { items, error } = readItemRows(rows)
    expect(error).toBeUndefined()
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ code: 'BRS-01', stockUom: 'gram', purchase: [{ uom: 'sak', factor: 5000 }], defaultPurchase: 'sak' })
  })

  it('isi terkompres (seperti berkas yang disimpan Excel) bisa dibaca', async () => {
    const stored = buildXlsx({ name: 'Item', title: [], header: ['Kode Item'], rows: [['A1']] })
    // Kompres ulang setiap berkas di dalam zip dengan deflate.
    const rows = await readXlsx(await recompress(stored))
    expect(rows[0]).toEqual(['Kode Item'])
    expect(rows[1]).toEqual(['A1'])
  })

  it('bukan berkas Excel ditolak', async () => {
    await expect(readXlsx(new TextEncoder().encode('bukan excel sama sekali, hanya teks biasa'))).rejects.toThrow(/bukan Excel/)
  })
})

describe('baris impor', () => {
  it('beberapa satuan beli dengan kode yang sama digabung', () => {
    const { items } = readItemRows([
      header,
      ['MIE-01', 'Mie Instan', 'Bahan Kering', '', 'pcs', 'Dus', 40, 'Ya', ''],
      ['MIE-01', '', '', '', '', 'Pack', '5', '', ''],
      ['mie-01', '', '', '', '', 'Renteng', '10', '', ''],
    ])
    expect(items).toHaveLength(1)
    expect(items[0]!.purchase.map(p => [p.uom, p.factor])).toEqual([
      ['Dus', 40],
      ['Pack', 5],
      ['Renteng', 10],
    ])
    expect(items[0]!.defaultPurchase).toBe('Dus')
    expect(items[0]!.problems).toEqual([])
  })

  it('kepala tabel dicari di bawah petunjuk; urutan kolom bebas; baris kosong dilewati', () => {
    const { items } = readItemRows([['Petunjuk'], [], ['Nama Item', 'Kode Item', 'Satuan Stok', 'Kategori'], ['Gula', 'GL-1', 'gram', 'Bahan Kering'], [], ['Ayam', 'AY-1', 'kg', 'Protein']])
    expect(items.map(i => [i.code, i.name, i.lines])).toEqual([
      ['GL-1', 'Gula', [4]],
      ['AY-1', 'Ayam', [6]],
    ])
  })

  it('angka penulisan Indonesia', () => {
    const { items } = readItemRows([header, ['B1', 'Beras', 'Bahan Kering', '', 'gram', 'sak', '5.000', '', ''], ['M1', 'Minyak', 'Bahan Kering', '', 'liter', 'jerigen', '2,5', '', '']])
    expect(items.map(i => i.purchase[0]!.factor)).toEqual([5000, 2.5])
  })

  it('masalah ditandai per baris', () => {
    const { items } = readItemRows([
      header,
      ['', 'Tanpa Kode', 'Bahan Kering', '', 'gram', '', '', '', ''],
      ['X1', '', '', '', '', 'sak', '', '', ''],
      ['X2', 'Gula', 'Bahan Kering', '', 'gram', 'sak', '-1', '', ''],
      ['X2', 'Gula Pasir', '', '', '', 'karung', 'abc', '', ''],
      ['X3', 'Ayam', 'Protein', '', 'kg', '', '3', '', 'Tidak'],
    ])
    expect(items.map(i => [i.code, i.problems])).toEqual([
      ['', ['Baris 2: Kode Item kosong.']],
      ['X1', ['Baris 3: Isi per Satuan Beli untuk sak kosong.', 'Baris 3: Nama Item kosong.', 'Baris 3: Kategori kosong.', 'Baris 3: Satuan Stok kosong.']],
      ['X2', ['Baris 4: Isi per Satuan Beli harus angka lebih dari nol.', 'Baris 5: Nama Item berbeda dengan baris 4 untuk kode yang sama.', 'Baris 5: Isi per Satuan Beli harus angka lebih dari nol.']],
      ['X3', ['Baris 6: Isi per Satuan Beli diisi tanpa Satuan Beli.']],
    ])
    expect(items[3]!.active).toBe(false)
  })

  it('tanpa kolom Kode Item: pesan jelas', () => {
    expect(readItemRows([['Nama', 'Harga']]).error).toMatch(/Kode Item/)
  })
})

describe('pemetaan dan rencana impor', () => {
  it('satuan dicocokkan dengan penulisan lain', () => {
    expect(matchUom('Gr', uoms)).toBe('gram')
    expect(matchUom(' KG ', uoms)).toBe('kg')
    expect(matchUom('Ltr', uoms)).toBe('liter')
    expect(matchUom('pc.', uoms)).toBe('pcs')
    expect(matchUom('sak', uoms)).toBeNull()
  })

  const rows = () =>
    readItemRows([
      header,
      ['BRS-01', 'Beras', 'bahan kering', 'Beras & Tepung', 'Gr', 'Sak', 5000, 'Ya', ''],
      ['MIE-01', 'Mie', 'Bahan Kering', 'Mie & Pasta', 'pcs', 'Dus', 40, 'Ya', ''],
      ['MIE-01', '', '', '', '', 'Pack', 5, '', ''],
      ['SPN-01', 'Spons', 'Peralatan', 'Dapur', 'pcs', '', '', '', ''],
    ]).items

  it('nama yang belum dikenal dikumpulkan sekali', () => {
    expect(findUnknowns(rows(), uoms, categories)).toEqual({
      uoms: ['Sak', 'Dus', 'Pack'],
      categories: ['Peralatan'],
      subcategories: [
        { key: 'bahan kering|mie & pasta', category: 'Bahan Kering', name: 'Mie & Pasta' },
        { key: 'peralatan|dapur', category: 'Peralatan', name: 'Dapur' },
      ],
    })
  })

  it('rencana: satuan dan kategori baru dibuat, yang dipetakan memakai id lama', () => {
    const items = rows()
    const mapping = defaultMapping(findUnknowns(items, uoms, categories))
    mapping.uoms['pack'] = 'kg'
    const plan = planImport(items, mapping, { uoms, categories, existing: [] }, false)
    expect(plan).toMatchObject({ created: 3, updated: 0, skipped: 0, problems: [] })
    expect(plan.payload.uoms).toEqual([
      { key: 'u1', name: 'Sak' },
      { key: 'u2', name: 'Dus' },
    ])
    expect(plan.payload.categories).toEqual([
      { key: 's1', name: 'Mie & Pasta', parent: 'kering' },
      { key: 'c1', name: 'Peralatan', parent: null },
      { key: 's2', name: 'Dapur', parent: 'new:c1' },
    ])
    expect(plan.payload.items[0]).toEqual({
      code: 'BRS-01',
      name: 'Beras',
      category: 'kering',
      subcategory: 'beras',
      stock_uom: 'gram',
      active: true,
      on_existing: 'skip',
      purchase: [{ uom: 'new:u1', factor: 5000 }],
      default_purchase: 'new:u1',
    })
    expect(plan.payload.items[1]!.purchase).toEqual([
      { uom: 'new:u2', factor: 40 },
      { uom: 'kg', factor: 5 },
    ])
  })

  it('satuan beli dipetakan ke satuan stok dengan isi selain 1 ditandai', () => {
    const items = rows()
    const mapping = defaultMapping(findUnknowns(items, uoms, categories))
    mapping.uoms['pack'] = 'pcs'
    const plan = planImport(items, mapping, { uoms, categories, existing: [] }, false)
    expect(plan.problems).toEqual([{ code: 'MIE-01', messages: ['Satuan beli Pack sama dengan satuan stok; isinya harus 1.'] }])
    expect(plan.payload.items.map(i => i.code)).toEqual(['BRS-01', 'SPN-01'])
  })

  it('kode yang sudah ada: dilewati atau ditimpa; satuan stok terkunci bila sudah punya satuan beli', () => {
    const items = rows()
    const mapping = defaultMapping(findUnknowns(items, uoms, categories))
    const existing = [
      { id: 'a', code: 'brs-01', stock_uom_id: 'kg', has_purchase: true },
      { id: 'b', code: 'SPN-01', stock_uom_id: 'pcs', has_purchase: false },
    ]
    expect(planImport(items, mapping, { uoms, categories, existing }, false)).toMatchObject({ created: 1, updated: 0, skipped: 2 })
    const overwrite = planImport(items, mapping, { uoms, categories, existing }, true)
    expect(overwrite).toMatchObject({ created: 1, updated: 1, skipped: 0 })
    expect(overwrite.problems).toEqual([{ code: 'BRS-01', messages: ['Satuan stok tidak bisa diganti karena item ini sudah punya satuan beli.'] }])
    expect(overwrite.payload.items.find(i => i.code === 'SPN-01')!.on_existing).toBe('update')
  })

  it('item bermasalah tidak ikut; satuan barunya juga tidak dibuat', () => {
    const items = readItemRows([header, ['X1', 'Gula', 'Bahan Kering', '', 'gram', 'karung', '-1', '', '']]).items
    const plan = planImport(items, defaultMapping(findUnknowns(items, uoms, categories)), { uoms, categories, existing: [] }, false)
    expect(plan.payload.items).toEqual([])
    expect(plan.payload.uoms).toEqual([])
    expect(plan.problems[0]!.code).toBe('X1')
  })

  it('templat berisi item yang ada: satu baris per satuan beli', () => {
    expect(
      templateRows([
        { code: 'MIE-01', name: 'Mie', category: 'Bahan Kering', subcategory: null, stock_uom: 'pcs', active: true, purchase: [
          { uom: 'dus', factor: 40, is_default: true },
          { uom: 'pack', factor: 5, is_default: false },
        ] },
        { code: 'SPN-01', name: 'Spons', category: 'Peralatan', subcategory: 'Dapur', stock_uom: 'pcs', active: false, purchase: [] },
      ]),
    ).toEqual([
      ['MIE-01', 'Mie', 'Bahan Kering', '', 'pcs', 'dus', 40, 'Ya', 'Ya'],
      ['MIE-01', '', '', '', '', 'pack', 5, '', ''],
      ['SPN-01', 'Spons', 'Peralatan', 'Dapur', 'pcs', '', null, '', 'Tidak'],
    ])
  })
})

/** Salinan zip dengan setiap berkas dikompres deflate (metode 8), seperti berkas dari Excel. */
async function recompress(stored: Uint8Array): Promise<Uint8Array> {
  const view = new DataView(stored.buffer, stored.byteOffset, stored.byteLength)
  const files: { name: Uint8Array; raw: Uint8Array; crc: number }[] = []
  let at = 0
  while (view.getUint32(at, true) === 0x04034b50) {
    const size = view.getUint32(at + 18, true)
    const nameLength = view.getUint16(at + 26, true)
    files.push({ name: stored.slice(at + 30, at + 30 + nameLength), raw: stored.slice(at + 30 + nameLength, at + 30 + nameLength + size), crc: view.getUint32(at + 14, true) })
    at += 30 + nameLength + size
  }
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const f of files) {
    const data = new Uint8Array(await new Response(new Blob([f.raw as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true)
    local.setUint16(8, 8, true)
    local.setUint32(14, f.crc, true)
    local.setUint32(18, data.length, true)
    local.setUint32(22, f.raw.length, true)
    local.setUint16(26, f.name.length, true)
    parts.push(new Uint8Array(local.buffer), f.name, data)
    const entry = new DataView(new ArrayBuffer(46))
    entry.setUint32(0, 0x02014b50, true)
    entry.setUint16(10, 8, true)
    entry.setUint32(16, f.crc, true)
    entry.setUint32(20, data.length, true)
    entry.setUint32(24, f.raw.length, true)
    entry.setUint16(28, f.name.length, true)
    entry.setUint32(42, offset, true)
    central.push(new Uint8Array(entry.buffer), f.name)
    offset += 30 + f.name.length + data.length
  }
  const centralSize = central.reduce((s, p) => s + p.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, centralSize, true)
  end.setUint32(16, offset, true)
  const all = [...parts, ...central, new Uint8Array(end.buffer)]
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0))
  let n = 0
  for (const p of all) {
    out.set(p, n)
    n += p.length
  }
  return out
}
