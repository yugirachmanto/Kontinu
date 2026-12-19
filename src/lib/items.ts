/**
 * Item Master (tahap I1): templat Excel, baca baris impor, cocokkan nama kategori dan satuan
 * dengan data yang ada, dan susun isi untuk import_items. Aturannya ditegakkan database; di sini
 * hanya agar masalah terlihat sebelum disimpan.
 */

import type { ReadCell } from './xlsx-read'

export interface Named {
  id: string
  name: string
}
export interface CategoryRef extends Named {
  parent_id: string | null
}
export interface ExistingItem {
  id: string
  code: string
  stock_uom_id: string
  /** Sudah punya satuan beli: satuan stok tidak bisa diganti. */
  has_purchase: boolean
}

export const templateHeader = [
  'Kode Item',
  'Nama Item',
  'Kategori',
  'Subkategori',
  'Satuan Stok',
  'Satuan Beli',
  'Isi per Satuan Beli',
  'Bawaan',
  'Aktif',
] as const

export const templateGuide = [
  'Templat Item Master Kontinu',
  'Satu baris = satu item. Item dengan beberapa satuan beli: tulis baris berikutnya dengan Kode Item yang sama, cukup isi Satuan Beli dan Isi per Satuan Beli.',
  'Isi per Satuan Beli dihitung dalam Satuan Stok. Contoh: Beras, Satuan Stok gram, Satuan Beli sak, isi 5000.',
  'Bawaan: tulis Ya pada satuan beli yang terpilih otomatis saat membeli. Aktif: Ya atau Tidak (kosong = Ya).',
  'Kategori, Subkategori, dan satuan yang belum ada bisa dipetakan atau dibuat saat impor. Kode yang sudah ada bisa ditimpa atau dilewati.',
]

/** Nama untuk dicocokkan: huruf kecil, spasi rapat. */
export const normalize = (value: string) => value.toLowerCase().replace(/\s+/g, ' ').trim()

// Penulisan lain untuk satuan bawaan.
const uomAliases: Record<string, string> = {
  g: 'gram',
  gr: 'gram',
  grm: 'gram',
  gram: 'gram',
  kilo: 'kg',
  kilogram: 'kg',
  kg: 'kg',
  mililiter: 'ml',
  ml: 'ml',
  l: 'liter',
  lt: 'liter',
  ltr: 'liter',
  liter: 'liter',
  litre: 'liter',
  pc: 'pcs',
  pcs: 'pcs',
  bks: 'bungkus',
  bungkus: 'bungkus',
}

export function matchUom(value: string, uoms: readonly Named[]): string | null {
  const key = normalize(value).replace(/\.$/, '')
  const exact = uoms.find(u => normalize(u.name) === key)
  if (exact) return exact.id
  const alias = uomAliases[key]
  return alias ? (uoms.find(u => normalize(u.name) === alias)?.id ?? null) : null
}

export function matchCategory(value: string, categories: readonly CategoryRef[], parent: string | null): string | null {
  const key = normalize(value)
  return categories.find(c => c.parent_id === parent && normalize(c.name) === key)?.id ?? null
}

export interface ImportPurchase {
  uom: string
  factor: number | null
  line: number
}

export interface ImportItem {
  code: string
  name: string
  category: string
  subcategory: string
  stockUom: string
  active: boolean
  purchase: ImportPurchase[]
  defaultPurchase: string | null
  lines: number[]
  problems: string[]
}

export const cellText = (value: ReadCell | undefined) => (value === null || value === undefined ? '' : String(value).trim())

export function cellNumber(value: ReadCell | undefined): number | null | 'invalid' {
  if (value === null || value === undefined || cellText(value) === '') return null
  if (typeof value === 'number') return value
  // Penulisan Indonesia: 5.000 atau 2,5.
  const text = cellText(value).replace(/\s/g, '')
  const normalized = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(text) ? text.replace(/\./g, '').replace(',', '.') : text.replace(',', '.')
  const n = Number(normalized)
  return Number.isFinite(n) ? n : 'invalid'
}

const yes = (value: ReadCell | undefined) => /^(ya|y|yes|true|1|aktif)$/i.test(cellText(value))
const no = (value: ReadCell | undefined) => /^(tidak|t|no|false|0|nonaktif)$/i.test(cellText(value))

/**
 * Baris Excel menjadi item. Kepala tabel dicari dari kolom "Kode Item"; urutan kolom boleh
 * berbeda. Baris dengan kode yang sama digabung menjadi satu item dengan beberapa satuan beli.
 */
export function readItemRows(rows: ReadCell[][]): { items: ImportItem[]; error?: string } {
  const headerAt = rows.findIndex(r => r.some(c => normalize(cellText(c)) === 'kode item'))
  if (headerAt < 0) return { items: [], error: 'Kolom "Kode Item" tidak ditemukan. Pakai templat dari halaman ini.' }
  const header = rows[headerAt]!.map(c => normalize(cellText(c)))
  const col = (name: string) => header.indexOf(normalize(name))
  const at = {
    code: col('Kode Item'),
    name: col('Nama Item'),
    category: col('Kategori'),
    subcategory: col('Subkategori'),
    stockUom: col('Satuan Stok'),
    purchaseUom: col('Satuan Beli'),
    factor: col('Isi per Satuan Beli'),
    isDefault: col('Bawaan'),
    active: col('Aktif'),
  }
  const missing = (['name', 'category', 'stockUom'] as const).filter(k => at[k] < 0)
  if (missing.length) return { items: [], error: 'Kolom Nama Item, Kategori, atau Satuan Stok tidak ditemukan. Pakai templat dari halaman ini.' }

  const byCode = new Map<string, ImportItem>()
  const order: ImportItem[] = []
  rows.slice(headerAt + 1).forEach((row, i) => {
    const line = headerAt + i + 2
    const get = (index: number) => (index < 0 ? undefined : row[index])
    if (!row.some(c => cellText(c) !== '')) return
    const code = cellText(get(at.code))
    const fields = {
      name: cellText(get(at.name)),
      category: cellText(get(at.category)),
      subcategory: cellText(get(at.subcategory)),
      stockUom: cellText(get(at.stockUom)),
    }
    const key = code.toUpperCase()
    let item = code ? byCode.get(key) : undefined
    if (!item) {
      item = { code, ...fields, active: !no(get(at.active)), purchase: [], defaultPurchase: null, lines: [], problems: [] }
      if (!code) item.problems.push(`Baris ${line}: Kode Item kosong.`)
      else byCode.set(key, item)
      order.push(item)
    } else {
      // Baris lanjutan: kolom item boleh kosong, tetapi tidak boleh berbeda.
      for (const [field, label] of [
        ['name', 'Nama Item'],
        ['category', 'Kategori'],
        ['subcategory', 'Subkategori'],
        ['stockUom', 'Satuan Stok'],
      ] as const) {
        if (fields[field] && normalize(fields[field]) !== normalize(item[field])) {
          item.problems.push(`Baris ${line}: ${label} berbeda dengan baris ${item.lines[0]} untuk kode yang sama.`)
        }
      }
    }
    item.lines.push(line)

    const uom = cellText(get(at.purchaseUom))
    const factor = cellNumber(get(at.factor))
    if (uom) {
      if (factor === null) item.problems.push(`Baris ${line}: Isi per Satuan Beli untuk ${uom} kosong.`)
      else if (factor === 'invalid' || factor <= 0) item.problems.push(`Baris ${line}: Isi per Satuan Beli harus angka lebih dari nol.`)
      const same = item.purchase.find(p => normalize(p.uom) === normalize(uom))
      if (same) item.problems.push(`Baris ${line}: satuan beli ${uom} sudah ditulis di baris ${same.line}.`)
      else item.purchase.push({ uom, factor: typeof factor === 'number' ? factor : null, line })
      if (yes(get(at.isDefault))) {
        if (item.defaultPurchase) item.problems.push(`Baris ${line}: satuan beli bawaan hanya satu per item.`)
        else item.defaultPurchase = uom
      }
    } else if (factor !== null) {
      item.problems.push(`Baris ${line}: Isi per Satuan Beli diisi tanpa Satuan Beli.`)
    }
  })

  for (const item of order) {
    const first = item.lines[0]
    if (item.code.length > 30) item.problems.push(`Baris ${first}: Kode Item paling panjang 30 karakter.`)
    if (!item.name) item.problems.push(`Baris ${first}: Nama Item kosong.`)
    else if (item.name.length > 80) item.problems.push(`Baris ${first}: Nama Item paling panjang 80 karakter.`)
    if (!item.category) item.problems.push(`Baris ${first}: Kategori kosong.`)
    if (!item.stockUom) item.problems.push(`Baris ${first}: Satuan Stok kosong.`)
  }
  return { items: order }
}

// ---------------------------------------------------------------------------
// Pemetaan: nama yang belum dikenal dipetakan ke data yang ada atau dibuat baru.
// ---------------------------------------------------------------------------

/** Pilihan untuk satu nama: id yang sudah ada, atau "new" untuk dibuat. */
export type Choice = string | 'new'

export interface Unknowns {
  uoms: string[]
  categories: string[]
  /** Subkategori per kategori: kunci `${kategori ternormalisasi}|${subkategori ternormalisasi}`. */
  subcategories: { key: string; category: string; name: string }[]
}

export interface Mapping {
  uoms: Record<string, Choice>
  categories: Record<string, Choice>
  subcategories: Record<string, Choice>
}

export const subKey = (category: string, sub: string) => `${normalize(category)}|${normalize(sub)}`

/** Nama satuan dan kategori di berkas yang tidak cocok otomatis dengan data yang ada. */
export function findUnknowns(items: readonly ImportItem[], uoms: readonly Named[], categories: readonly CategoryRef[]): Unknowns {
  const result: Unknowns = { uoms: [], categories: [], subcategories: [] }
  const seen = new Set<string>()
  const add = (list: string[], kind: string, value: string) => {
    if (!value || seen.has(`${kind}:${normalize(value)}`)) return
    seen.add(`${kind}:${normalize(value)}`)
    list.push(value)
  }
  for (const item of items) {
    for (const u of [item.stockUom, ...item.purchase.map(p => p.uom)]) if (u && !matchUom(u, uoms)) add(result.uoms, 'u', u)
    if (item.category && !matchCategory(item.category, categories, null)) add(result.categories, 'c', item.category)
    if (item.subcategory && item.category) {
      const parent = matchCategory(item.category, categories, null)
      const key = subKey(item.category, item.subcategory)
      if ((!parent || !matchCategory(item.subcategory, categories, parent)) && !seen.has(`s:${key}`)) {
        seen.add(`s:${key}`)
        result.subcategories.push({ key, category: item.category, name: item.subcategory })
      }
    }
  }
  return result
}

/** Pemetaan awal: semua nama yang belum dikenal dibuat baru. */
export function defaultMapping(unknowns: Unknowns): Mapping {
  return {
    uoms: Object.fromEntries(unknowns.uoms.map(u => [normalize(u), 'new'])),
    categories: Object.fromEntries(unknowns.categories.map(c => [normalize(c), 'new'])),
    subcategories: Object.fromEntries(unknowns.subcategories.map(s => [s.key, 'new'])),
  }
}

export interface ImportPayload {
  uoms: { key: string; name: string }[]
  categories: { key: string; name: string; parent: string | null }[]
  items: {
    code: string
    name: string
    category: string
    subcategory: string | null
    stock_uom: string
    active: boolean
    on_existing: 'update' | 'skip'
    purchase: { uom: string; factor: number }[]
    default_purchase: string | null
  }[]
}

export interface ImportPlan {
  payload: ImportPayload
  /** Item yang dibuat, ditimpa, atau dilewati; item bermasalah tidak ikut disimpan. */
  created: number
  updated: number
  skipped: number
  problems: { code: string; messages: string[] }[]
}

/**
 * Susun isi import_items dari baris dan pemetaan. Item dengan masalah (termasuk satuan stok yang
 * tidak bisa diganti) tidak dimasukkan dan dilaporkan.
 */
export function planImport(
  items: readonly ImportItem[],
  mapping: Mapping,
  data: { uoms: readonly Named[]; categories: readonly CategoryRef[]; existing: readonly ExistingItem[] },
  overwrite: boolean,
): ImportPlan {
  const payload: ImportPayload = { uoms: [], categories: [], items: [] }
  const newUoms = new Map<string, string>()
  const newCategories = new Map<string, string>()
  const newSubs = new Map<string, string>()

  const uomRef = (name: string): string | null => {
    const found = matchUom(name, data.uoms)
    if (found) return found
    const choice = mapping.uoms[normalize(name)]
    if (!choice) return null
    if (choice !== 'new') return choice
    const key = normalize(name)
    if (!newUoms.has(key)) {
      newUoms.set(key, `new:u${newUoms.size + 1}`)
      payload.uoms.push({ key: `u${newUoms.size}`, name: name.trim().toUpperCase().slice(0, 20) })
    }
    return newUoms.get(key)!
  }
  const categoryRef = (name: string): string | null => {
    const found = matchCategory(name, data.categories, null)
    if (found) return found
    const choice = mapping.categories[normalize(name)]
    if (!choice) return null
    if (choice !== 'new') return choice
    const key = normalize(name)
    if (!newCategories.has(key)) {
      newCategories.set(key, `new:c${newCategories.size + 1}`)
      payload.categories.push({ key: `c${newCategories.size}`, name: name.trim().slice(0, 40), parent: null })
    }
    return newCategories.get(key)!
  }
  const subRef = (category: string, parent: string, name: string): string | null => {
    if (!parent.startsWith('new:')) {
      const found = matchCategory(name, data.categories, parent)
      if (found) return found
    }
    const key = subKey(category, name)
    const choice = mapping.subcategories[key]
    if (!choice) return null
    if (choice !== 'new') return choice
    // Kategori dipetakan ke kategori yang ada: subkategori baru di bawahnya.
    const fullKey = `${parent}|${normalize(name)}`
    if (!newSubs.has(fullKey)) {
      const ref = `s${newSubs.size + 1}`
      newSubs.set(fullKey, `new:${ref}`)
      payload.categories.push({ key: ref, name: name.trim().slice(0, 40), parent })
    }
    return newSubs.get(fullKey)!
  }

  const existingByCode = new Map(data.existing.map(e => [e.code.toUpperCase(), e]))
  const plan: ImportPlan = { payload, created: 0, updated: 0, skipped: 0, problems: [] }
  for (const item of items) {
    const messages = [...item.problems]
    const existing = existingByCode.get(item.code.toUpperCase())
    if (existing && !overwrite) {
      plan.skipped++
      continue
    }
    const category = item.category ? categoryRef(item.category) : null
    const stock = item.stockUom ? uomRef(item.stockUom) : null
    const sub = item.subcategory && category ? subRef(item.category, category, item.subcategory) : null
    if (item.category && !category) messages.push(`Kategori ${item.category} belum dipetakan.`)
    if (item.stockUom && !stock) messages.push(`Satuan ${item.stockUom} belum dipetakan.`)
    const purchase = item.purchase.flatMap(p => {
      const ref = uomRef(p.uom)
      if (!ref) messages.push(`Satuan ${p.uom} belum dipetakan.`)
      return ref && p.factor ? [{ uom: ref, factor: p.factor }] : []
    })
    // Satuan beli yang sama dengan satuan stok dilewati database (isinya selalu 1).
    for (const p of item.purchase) {
      if (stock && p.factor !== 1 && uomRef(p.uom) === stock) messages.push(`Satuan beli ${p.uom} sama dengan satuan stok; isinya harus 1.`)
    }
    if (existing && stock && existing.has_purchase && existing.stock_uom_id !== stock) {
      messages.push('Satuan stok tidak bisa diganti karena item ini sudah punya satuan beli.')
    }
    if (messages.length) {
      plan.problems.push({ code: item.code || `Baris ${item.lines[0]}`, messages })
      continue
    }
    payload.items.push({
      code: item.code,
      name: item.name,
      category: category!,
      subcategory: sub,
      stock_uom: stock!,
      active: item.active,
      on_existing: existing ? 'update' : 'skip',
      purchase: purchase.filter(p => p.uom !== stock),
      default_purchase: item.defaultPurchase ? uomRef(item.defaultPurchase) : null,
    })
    if (existing) plan.updated++
    else plan.created++
  }
  // Hanya buat satuan dan kategori baru yang dipakai item yang ikut disimpan.
  const used = JSON.stringify(payload.items)
  payload.uoms = payload.uoms.filter(u => used.includes(`"new:${u.key}"`))
  const usedCats = new Set(
    payload.categories.filter(c => used.includes(`"new:${c.key}"`)).flatMap(c => [c.key, c.parent?.replace(/^new:/, '') ?? '']),
  )
  payload.categories = payload.categories.filter(c => usedCats.has(c.key))
  return plan
}

/** Baris templat dari item yang sudah ada, agar templat bisa dipakai untuk mengubah sekaligus. */
export function templateRows(
  items: readonly {
    code: string
    name: string
    category: string
    subcategory: string | null
    stock_uom: string
    active: boolean
    purchase: { uom: string; factor: number; is_default: boolean }[]
  }[],
): (string | number | null)[][] {
  return items.flatMap((item): (string | number | null)[][] => {
    const base: (string | number | null)[] = [item.code, item.name, item.category, item.subcategory ?? '', item.stock_uom]
    const active = item.active ? 'Ya' : 'Tidak'
    if (!item.purchase.length) return [[...base, '', null, '', active]]
    return item.purchase.map((p, i) => [
      ...(i === 0 ? base : [item.code, '', '', '', '']),
      p.uom,
      p.factor,
      p.is_default ? 'Ya' : '',
      i === 0 ? active : '',
    ])
  })
}
