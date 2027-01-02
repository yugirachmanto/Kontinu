/** Tahap P2a: label penerimaan barang, invoice, dan kartu stok. */

export const PURCHASE_BUCKET = 'purchase-docs'

export type ReceiptStatus = 'draft' | 'submitted' | 'cancelled'
export const receiptStatusLabel: Record<ReceiptStatus, string> = { draft: 'Draf', submitted: 'Diterima', cancelled: 'Dibatalkan' }

export type InvoiceStatus = 'pending_approval' | 'verified' | 'cancelled'
export const invoiceStatusLabel: Record<InvoiceStatus, string> = {
  pending_approval: 'Menunggu Persetujuan',
  verified: 'Terverifikasi',
  cancelled: 'Dibatalkan',
}

export const photoKindLabel = { nota: 'Nota', invoice: 'Invoice', surat_jalan: 'Surat Jalan', barang: 'Foto Barang', ditolak: 'Barang Ditolak' } as const
export type PhotoKind = keyof typeof photoKindLabel

export const movementLabel: Record<string, string> = {
  opening: 'Stock Awal',
  in: 'Stok Masuk',
  usage: 'Pemakaian',
  count: 'Opname',
  receipt: 'Penerimaan',
  receipt_void: 'Batal Penerimaan',
  receipt_late: 'Penerimaan (GR Susulan)',
  late_correction: 'Koreksi GR Susulan',
  revalue: 'Selisih Harga Invoice',
  count_fix: 'Koreksi Opname',
  waste: 'Waste',
}

/**
 * "1.250,5" atau "1250,5" → 1250.5; kosong = 0; tidak dikenali = NaN.
 * Titik hanya pemisah ribuan bila polanya ribuan; "0.5" dan "1.5" tetap desimal.
 */
export function parseAmount(value: string) {
  const text = value.trim()
  const thousands = /^[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(text)
  return Number((thousands ? text.replace(/\./g, '') : text).replace(',', '.'))
}
export const amountText = (value: number | string) => String(Number(value)).replace('.', ',')

/** Satu baris isian GR; dipakai halaman server dan formulir klien. */
export interface ReceiptRow {
  key: string
  order_line_id: string | null
  item_id: string
  uom_id: string
  /** Baris PO: nama, satuan, dan sisa yang belum datang. */
  name?: string
  uom?: string
  remaining?: number
  qty: string
  rejected: string
  rejectReason: string
  overReason: string
  total: string
  bonus: boolean
}

export const blankRow = (key: string, bonus = false): ReceiptRow => ({
  key,
  order_line_id: null,
  item_id: '',
  uom_id: '',
  qty: '',
  rejected: '',
  rejectReason: '',
  overReason: '',
  total: '',
  bonus,
})
