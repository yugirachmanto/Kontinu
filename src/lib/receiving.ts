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
  revalue: 'Selisih Harga Invoice',
}

/** "1.250,5" atau "1250,5" → 1250.5; kosong = 0; tidak dikenali = NaN. */
export const parseAmount = (value: string) => Number(value.trim().replace(/\./g, '').replace(',', '.'))
export const amountText = (value: number | string) => String(Number(value)).replace('.', ',')
