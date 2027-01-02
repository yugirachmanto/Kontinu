/** Satu baris ringkasan stok (public.stock_overview). */
export interface StockItem {
  id: string
  code: string
  name: string
  uom: string
  qty: number
  negative: boolean
  unit_price: number | null
  value: number | null
}

export const formatQty = (value: number | string) => Number(value).toLocaleString('id-ID', { maximumFractionDigits: 4 })

/** Jam di zona waktu outlet sebagai "YYYY-MM-DDTHH:MM", bentuk yang dipakai input datetime-local. */
export const localDateTime = (iso: string, timeZone: string) =>
  new Date(iso).toLocaleString('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(' ', 'T')

/** "2 Jan 14.05" di zona waktu outlet. */
export const formatCountTime = (iso: string, timeZone: string) =>
  new Date(iso).toLocaleString('id-ID', { timeZone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export type CountStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'cancelled'

export const countStatusLabel: Record<CountStatus, string> = {
  draft: 'Draf',
  submitted: 'Menunggu Persetujuan',
  approved: 'Disetujui',
  rejected: 'Ditolak',
  cancelled: 'Dibatalkan',
}

export interface CountUnit {
  name: string
  /** Isi dalam satuan stok. */
  factor: number
}

/** Satuan beli yang berlaku pada tanggal itu, per item, dari yang terbesar. Baris harus urut valid_from terbaru dulu. */
export function countUnits(rows: { item_id: string; uom_id: string; factor: number | string; valid_from: string }[], names: Map<string, string>, at: string) {
  const current = new Map<string, Map<string, CountUnit>>()
  for (const r of rows) {
    if (r.valid_from > at) continue
    const mine = current.get(r.item_id) ?? new Map<string, CountUnit>()
    current.set(r.item_id, mine)
    if (!mine.has(r.uom_id)) mine.set(r.uom_id, { name: names.get(r.uom_id) ?? '', factor: Number(r.factor) })
  }
  return new Map([...current].map(([item, units]) => [item, [...units.values()].sort((a, b) => b.factor - a.factor)]))
}

/** Jumlah dalam satuan beli menjadi satuan stok, empat desimal seperti yang disimpan. */
export const toStockQty = (qty: number, factor: number) => Math.round(qty * factor * 10000) / 10000
