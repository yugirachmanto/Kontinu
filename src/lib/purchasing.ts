/** Tahap P1: label status dan pesan WhatsApp untuk Store Request dan Purchase Order. */

export type RequestStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'cancelled' | 'closed'
export const requestStatusLabel: Record<RequestStatus, string> = {
  draft: 'Draf',
  submitted: 'Menunggu Persetujuan',
  approved: 'Disetujui',
  rejected: 'Ditolak',
  cancelled: 'Dibatalkan',
  closed: 'Ditutup',
}

export type OrderStatus = 'pending_approval' | 'open' | 'sent' | 'cancelled'
export const orderStatusLabel: Record<OrderStatus, string> = {
  pending_approval: 'Menunggu Persetujuan',
  open: 'Belum Dikirim',
  sent: 'Terkirim',
  cancelled: 'Dibatalkan',
}

export const paymentMethodLabel = { bank: 'Bank', term: 'Tempo', petty_cash: 'Petty Cash' } as const
export type VendorPayment = keyof typeof paymentMethodLabel

/**
 * Nomor WhatsApp untuk disimpan: angka saja dengan kode negara. "0812…" dan "812…" dianggap nomor
 * Indonesia. Kosong = null; yang tidak dikenali = undefined.
 */
export function normalizeWhatsapp(value: string): string | null | undefined {
  const raw = value.trim()
  if (!raw) return null
  if (!/^\+?[0-9 ().-]+$/.test(raw)) return undefined
  let digits = raw.replace(/\D/g, '')
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`
  else if (digits.startsWith('8')) digits = `62${digits}`
  return /^[1-9][0-9]{7,14}$/.test(digits) ? digits : undefined
}

export const rupiah = (value: number | string) => `Rp${Number(value).toLocaleString('id-ID', { maximumFractionDigits: 2 })}`
const amount = (value: number | string) => Number(value).toLocaleString('id-ID', { maximumFractionDigits: 4 })

export const formatDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

export interface OrderText {
  number: string
  business: string
  outlet: string
  vendor: string
  needDate: string | null
  note: string | null
  lines: { name: string; uom: string; qty: number }[]
}

/** Teks pesanan untuk vendor, tanpa harga. Baris item dan satuan yang sama dijumlahkan. */
export function orderMessage(order: OrderText): string {
  const merged = new Map<string, { name: string; uom: string; qty: number }>()
  for (const line of order.lines) {
    const key = `${line.name}\n${line.uom}`
    const found = merged.get(key)
    if (found) found.qty += line.qty
    else merged.set(key, { ...line })
  }
  return [
    `Halo ${order.vendor}, kami dari ${order.business} (${order.outlet}) ingin memesan:`,
    `No. PO: ${order.number}`,
    '',
    ...[...merged.values()].map((l, i) => `${i + 1}. ${l.name} - ${amount(l.qty)} ${l.uom}`),
    '',
    ...(order.needDate ? [`Mohon dikirim: ${formatDay(order.needDate)}`] : []),
    ...(order.note ? [`Catatan: ${order.note}`] : []),
    'Terima kasih.',
  ].join('\n')
}

export const whatsappLink = (phone: string, text: string) => `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
