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
