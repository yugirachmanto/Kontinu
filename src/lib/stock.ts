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

export type CountStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'cancelled'

export const countStatusLabel: Record<CountStatus, string> = {
  draft: 'Draf',
  submitted: 'Menunggu Persetujuan',
  approved: 'Disetujui',
  rejected: 'Ditolak',
  cancelled: 'Dibatalkan',
}
