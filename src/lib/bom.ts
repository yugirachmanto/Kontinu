/** BoM dan HPP (tahap I2): jenis menu, baris BoM, dan hitungan biaya bahan untuk tampilan. */

import { businessDateAt } from './outbox'

export type MenuKind = 'produced' | 'ready' | 'bundle'

export const menuKinds: { value: MenuKind; label: string; hint: string }[] = [
  { value: 'produced', label: 'Produksi', hint: 'Dimasak atau diracik per pesanan dari beberapa bahan, misalnya Nasi Goreng atau Latte.' },
  { value: 'ready', label: 'Siap Jual (RTD)', hint: 'Dijual apa adanya dari satu item stok, misalnya air mineral botol atau kerupuk bungkus.' },
  { value: 'bundle', label: 'Paket', hint: 'Gabungan beberapa menu atau item. Bahannya diambil dari BoM tiap menu di dalamnya.' },
]

export const menuKindLabel = (kind: MenuKind | null | undefined) => menuKinds.find(k => k.value === kind)?.label ?? 'Belum Dipilih'

/** Baris BoM seperti yang disimpan save_bom_draft. */
export type BomLine =
  | { action: 'add'; item_id: string; qty: number }
  | { action: 'add'; component_menu_id: string; qty: number }
  | { action: 'swap'; from_item_id: string; item_id: string | null; ratio: number }

/** Alasan baris penjualan belum punya HPP. */
export type CostGapReason = 'no_bom' | 'no_price'

export const costGapReasonLabel: Record<CostGapReason, string> = {
  no_bom: 'belum ada BoM',
  no_price: 'ada bahan tanpa harga awal',
}

/**
 * Biaya bahan langsung satu porsi untuk pratinjau di layar BoM: takaran item x harga per satuan
 * stok, ditambah biaya menu komponen (Paket). Kosong bila ada item tanpa harga atau menu
 * komponen tanpa biaya. Baris ganti bahan tidak dihitung di sini (bergantung pada menunya).
 */
export function directCost(
  lines: readonly BomLine[],
  itemPrice: (item: string) => number | null | undefined,
  menuCost: (menu: string) => number | null | undefined,
): number | null {
  let total = 0
  for (const line of lines) {
    if (line.action === 'swap') continue
    const unit = 'component_menu_id' in line ? menuCost(line.component_menu_id) : itemPrice(line.item_id)
    if (unit === null || unit === undefined) return null
    total += unit * line.qty
  }
  return total
}

/** Perlakuan biaya kategori item (tahap I2b). */
export type CostTreatment = 'inventory' | 'expense'

export const costTreatments: { value: CostTreatment; label: string; hint: string }[] = [
  {
    value: 'inventory',
    label: 'Persediaan',
    hint: 'Dicatat sebagai stok. Biayanya masuk HPP lewat BoM: takaran x harga rata-rata bahan di outlet.',
  },
  {
    value: 'expense',
    label: 'Langsung Dibebankan',
    hint: 'Jadi biaya saat dibeli, misalnya sayur dan buah, air, kemasan, atau guest supplies. Di BoM biayanya 0; takarannya untuk dokumentasi resep.',
  },
]

export const costTreatmentLabel = (value: CostTreatment) => costTreatments.find(t => t.value === value)!.label

/**
 * "Hari ini" untuk BoM dan harga awal: hari bisnis outlet aktif yang paling awal (jam ganti hari
 * bawaan 04.00), bukan tanggal kalender. Cermin app.business_today.
 */
export function businessToday(outlets: readonly { timezone: string; day_cutoff_minutes: number }[], now = new Date()): string {
  const days = outlets.map(o => businessDateAt(now, o.timezone, o.day_cutoff_minutes)).sort()
  return days[0] ?? businessDateAt(now, 'Asia/Jakarta', 0)
}

/** HPP = biaya bahan langsung + biaya tidak langsung (basis poin), dibulatkan ke rupiah. */
export const withIndirect = (direct: number, bps: number) => Math.round((direct * (10_000 + bps)) / 10_000)

/** Hasil `bom_costs` untuk satu menu: biaya bahan di outlet yang dipilih. */
export interface MenuCost {
  id: string
  direct: number | null
  reason: CostGapReason | null
  /** Biaya bahan termurah dan termahal antar outlet; kosong bila hanya satu outlet. */
  min: number | null
  max: number | null
  /** Id item yang masih memakai harga awal, dan yang langsung dibebankan (Rp0). */
  initial: string[]
  expensed: string[]
}

export interface ItemCost {
  price: number | null
  source: 'average' | 'initial' | null
  initial: number | null
}

export interface BomCosts {
  menus: MenuCost[]
  names: Record<string, string>
  items: Record<string, ItemCost> | null
}

/** Food cost: HPP dibagi harga jual, dalam persen satu angka di belakang koma; kosong tanpa harga jual. */
export const foodCost = (hpp: number, price: number | null | undefined): string | null =>
  price ? `${String(Math.round((hpp * 1000) / price) / 10).replace('.', ',')}%` : null

/** 1000 → "10%", 1250 → "12,5%". */
export const formatPercent = (bps: number) => `${String(bps / 100).replace('.', ',')}%`

/** "12,5" atau "12.5" → 1250 basis poin; kosong atau di luar 0–100 → null. */
export function parsePercent(input: string): number | null {
  const cleaned = input.replace(/[\s%]/g, '').replace(',', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null
  const bps = Math.round(Number(cleaned) * 100)
  return bps >= 0 && bps <= 10_000 ? bps : null
}

/**
 * Takaran atau rasio yang diketik: "18", "2,5", "1.000" → angka; maksimal 4 angka di belakang koma.
 * Kosong, nol, minus, atau bukan angka → null.
 */
export function parseQty(input: string, { allowZero = false } = {}): number | null {
  const clean = input.replace(/\s/g, '')
  if (!clean) return null
  const normalized = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(clean) ? clean.replace(/\./g, '').replace(',', '.') : clean.replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null
  const n = Math.round(Number(normalized) * 10_000) / 10_000
  if (!Number.isFinite(n) || n >= 1e9) return null
  return n > 0 || (allowZero && n === 0) ? n : null
}

/** Takaran untuk tampilan: 18 → "18", 2.5 → "2,5", 1500 → "1.500". */
export function formatQty(n: number): string {
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 4 }).format(n)
}

/** Rupiah dengan pecahan bila kecil: 13 → "Rp13", 0.5 → "Rp0,5". */
export function formatUnitPrice(n: number): string {
  return `Rp${new Intl.NumberFormat('id-ID', { maximumFractionDigits: n < 100 ? 2 : 0 }).format(n)}`
}

/** Hasil `bom_overview`: per menu dan per pilihan tambahan, versi yang berlaku hari ini dan biayanya. */
export interface BomOverview {
  indirect_cost_bps: number
  menus: {
    id: string
    name: string
    active: boolean
    category_id: string | null
    kind: MenuKind | null
    version: number | null
    valid_from: string | null
    draft_id: string | null
    next_valid_from: string | null
    /** Kosong bagi yang tidak boleh melihat harga. */
    cost: { direct: number | null; reason: CostGapReason | null } | null
  }[]
  modifiers: {
    id: string
    name: string
    group_name: string
    active: boolean
    version: number | null
    valid_from: string | null
    draft_id: string | null
  }[]
}
