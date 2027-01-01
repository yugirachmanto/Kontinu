/**
 * Struk pelanggan dan tiket dapur pesanan langsung, sebagai dokumen cetak (lihat printing/escpos).
 * Isinya dari keranjang dan pembayaran di tablet: sama dengan yang dikirim ke server, sehingga
 * struk tetap bisa dicetak saat tidak tersambung.
 */

import type { Totals } from '../domain/bill'
import { formatAmount } from './menu'
import { newDocument, type PrintDocument, type RasterImage } from './printing/escpos'
import { stationGroups, ticketTitle } from './stations'

export interface ReceiptLine {
  name: string
  qty: number
  /** Harga satu porsi, sudah termasuk pilihan tambahan. */
  unitPrice: number
  modifiers: string[]
  note: string | null
  /** Diskon baris dalam rupiah dan labelnya ("10%"). */
  discount: number
  discountLabel?: string
  compliment: boolean
}

export interface ReceiptPayment {
  name: string
  /** Nilai yang dibayar; untuk tunai: uang yang diterima. */
  amount: number
}

/** Kepala dan kaki struk per outlet, diatur di back office. Kosong berarti tidak dicetak. */
export interface ReceiptHeader {
  logo: RasterImage | null
  address: string
  phone: string
  /** NPWP. */
  taxId: string
  /** Teks penutup; kosong berarti "Terima kasih". */
  footer: string
}

export const emptyReceiptHeader: ReceiptHeader = { logo: null, address: '', phone: '', taxId: '', footer: '' }

/** Baris receipt_settings di database. */
export interface ReceiptSettingsRow {
  address: string
  phone: string
  tax_id: string
  footer: string
  logo: string | null
  logo_width: number | null
  logo_height: number | null
}

export function toReceiptHeader(row: ReceiptSettingsRow): ReceiptHeader {
  return {
    logo: row.logo && row.logo_width && row.logo_height ? { width: row.logo_width, height: row.logo_height, data: row.logo } : null,
    address: row.address,
    phone: row.phone,
    taxId: row.tax_id,
    footer: row.footer,
  }
}

export interface Receipt {
  business: string
  outlet: string
  /** Salinan lama tanpa pengaturan struk: tidak ada. */
  header?: ReceiptHeader
  billNumber: string
  /** Waktu bayar (ISO). */
  at: string
  timeZone: string
  cashier: string
  /** "Meja A1", "Bawa Pulang", atau nama kanal. */
  label: string
  /** Nama pelanggan atau nomor meja yang diisi kasir untuk pesanan langsung. */
  customer?: string | null
  queueNumber: number | null
  /** Nomor pesanan di aplikasi kanal. */
  channelRef?: string | null
  lines: ReceiptLine[]
  totals: Pick<Totals, 'gross' | 'discount' | 'net' | 'service' | 'tax' | 'rounding' | 'total'>
  orderDiscount: number
  orderDiscountLabel?: string
  serviceIncluded: boolean
  taxIncluded: boolean
  /** Pembulatan tunai, nol atau negatif. */
  cashRounding: number
  payments: ReceiptPayment[]
  change: number
  /** Belum terkirim ke server: nomor struk bisa berubah. */
  pending: boolean
  /** Cetak ulang: diberi tanda supaya tidak disangka struk transaksi baru. */
  copy?: boolean
}

const money = (n: number) => formatAmount(n)
const minus = (n: number) => `-${formatAmount(n)}`

function stamp(iso: string, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(iso))
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? ''
  return `${get('day')}-${get('month')}-${get('year')} ${get('hour')}:${get('minute')}`
}

/** Struk 58 mm: kepala, item, rincian total, pembayaran. */
export function receiptDocument(r: Receipt): PrintDocument {
  const d = newDocument()
  const ops = d.ops
  const h = r.header ?? emptyReceiptHeader
  if (h.logo) ops.push({ t: 'image', image: h.logo })
  if (r.business) ops.push({ t: 'text', text: r.business, bold: true, align: 'center' })
  if (r.outlet && r.outlet !== r.business) ops.push({ t: 'text', text: r.outlet, align: 'center' })
  if (h.address.trim()) ops.push({ t: 'text', text: h.address.trim(), align: 'center' })
  if (h.phone.trim()) ops.push({ t: 'text', text: `Telp ${h.phone.trim()}`, align: 'center' })
  if (h.taxId.trim()) ops.push({ t: 'text', text: `NPWP ${h.taxId.trim()}`, align: 'center' })
  ops.push({ t: 'rule' })
  if (r.copy) ops.push({ t: 'text', text: 'SALINAN', bold: true, align: 'center' })
  ops.push({ t: 'text', text: r.billNumber })
  ops.push({ t: 'text', text: stamp(r.at, r.timeZone) })
  if (r.cashier) ops.push({ t: 'text', text: `Kasir: ${r.cashier}` })
  ops.push({ t: 'text', text: r.channelRef ? `${r.label} #${r.channelRef}` : r.label, bold: true })
  if (r.customer) ops.push({ t: 'text', text: `Untuk: ${r.customer}`, bold: true })
  if (r.queueNumber) ops.push({ t: 'text', text: `ANTREAN ${r.queueNumber}`, bold: true, align: 'center', large: true })
  ops.push({ t: 'rule' })

  for (const l of r.lines) {
    ops.push({ t: 'text', text: l.name })
    if (l.modifiers.length) ops.push({ t: 'text', text: `  + ${l.modifiers.join(', ')}` })
    if (l.note) ops.push({ t: 'text', text: `  * ${l.note}` })
    const value = l.unitPrice * l.qty
    ops.push({ t: 'pair', left: `  ${l.qty} x ${money(l.unitPrice)}`, right: money(value) })
    if (l.compliment) ops.push({ t: 'pair', left: '  Compliment', right: minus(value) })
    else if (l.discount > 0) ops.push({ t: 'pair', left: `  Diskon${l.discountLabel ? ` ${l.discountLabel}` : ''}`, right: minus(l.discount) })
  }
  ops.push({ t: 'rule' })

  const t = r.totals
  const lineDiscount = t.discount - r.orderDiscount
  ops.push({ t: 'pair', left: 'Subtotal', right: money(t.gross - lineDiscount) })
  if (r.orderDiscount > 0) {
    ops.push({ t: 'pair', left: `Diskon${r.orderDiscountLabel ? ` ${r.orderDiscountLabel}` : ''}`, right: minus(r.orderDiscount) })
  }
  // Service dan pajak yang ditambahkan di atas harga tampil sebagai baris; yang sudah termasuk
  // di harga dicatat di bawah total. Selisih apa pun masuk baris pajak, supaya jumlahnya selalu cocok.
  const afterDiscount = t.gross - t.discount
  const addedService = r.serviceIncluded ? 0 : t.service
  const addedTax = t.total - t.rounding - afterDiscount - addedService
  if (addedService > 0) ops.push({ t: 'pair', left: 'Service', right: money(addedService) })
  if (addedTax > 0) ops.push({ t: 'pair', left: 'Pajak', right: money(addedTax) })
  if (t.rounding !== 0) ops.push({ t: 'pair', left: 'Pembulatan', right: money(t.rounding) })
  ops.push({ t: 'rule', char: '=' })
  ops.push({ t: 'pair', left: 'TOTAL', right: `Rp${money(t.total)}`, bold: true })
  if (r.cashRounding !== 0) {
    ops.push({ t: 'pair', left: 'Pembulatan Tunai', right: money(r.cashRounding) })
    ops.push({ t: 'pair', left: 'Dibayar', right: `Rp${money(t.total + r.cashRounding)}`, bold: true })
  }
  for (const p of r.payments) ops.push({ t: 'pair', left: p.name, right: money(p.amount) })
  if (r.change > 0) ops.push({ t: 'pair', left: 'Kembali', right: money(r.change) })

  const includedService = r.serviceIncluded ? t.service : 0
  const includedTax = t.tax - Math.max(0, addedTax)
  if (includedService > 0 || includedTax > 0) {
    ops.push({ t: 'rule' })
    if (includedService > 0) ops.push({ t: 'pair', left: 'Harga termasuk service', right: money(includedService) })
    if (includedTax > 0) ops.push({ t: 'pair', left: 'Harga termasuk pajak', right: money(includedTax) })
  }

  ops.push({ t: 'rule' })
  if (r.pending) ops.push({ t: 'text', text: 'Dicatat tanpa internet', align: 'center' })
  ops.push({ t: 'text', text: h.footer.trim() || 'Terima kasih', align: 'center' })
  ops.push({ t: 'feed', lines: 2 })
  return d
}

export interface KitchenLine {
  name: string
  qty: number
  modifiers: string[]
  note: string | null
  /** Stall tempat item ini dicetak (Tahap K1); kosong: tiket tanpa nama stall. */
  station_id?: string | null
  station_name?: string | null
}

export interface OrderKitchen {
  /** Nama pelanggan atau nomor meja yang diisi kasir. */
  customer: string | null
  queueNumber: number | null
  /** Jenis pesanan atau nama kanal. */
  label: string
  channelRef: string | null
  billNumber: string
  at: string
  timeZone: string
  lines: KitchenLine[]
  /** Jumlah tamu Makan di Tempat. */
  pax?: number | null
  /** Nama kasir yang mencatat pesanan. */
  cashier?: string | null
  /** Nama stall di kepala tiket; kosong: TIKET DAPUR. */
  station?: string | null
}

/** "ZA1-K1-261209-0007" → "0007": cukup untuk mencocokkan tiket dengan struk di hari yang sama. */
const shortBill = (bill: string) => bill.split('-').pop() ?? bill

/**
 * Tiket dapur pesanan langsung, untuk dapur dan pengantar: penanda besar (nama pelanggan atau
 * nomor meja, kalau tidak ada nomor antrean, kalau tidak ada nomor struk), lalu item tanpa harga.
 */
export function kitchenDocument(o: OrderKitchen): PrintDocument {
  const d = newDocument()
  const heading = o.customer ?? (o.queueNumber ? `ANTREAN ${o.queueNumber}` : `#${shortBill(o.billNumber)}`)
  d.ops.push({ t: 'text', text: ticketTitle(o.station), bold: true, align: 'center' })
  d.ops.push({ t: 'text', text: heading, bold: true, align: 'center', large: true })
  if (o.customer && o.queueNumber) d.ops.push({ t: 'text', text: `Antrean ${o.queueNumber}`, bold: true, align: 'center' })
  d.ops.push(
    { t: 'text', text: o.channelRef ? `${o.label} #${o.channelRef}` : o.label, align: 'center' },
    { t: 'text', text: `Struk ${o.billNumber}`, align: 'center' },
    { t: 'text', text: `Jam ${stamp(o.at, o.timeZone).slice(-5)}`, align: 'center' },
  )
  if (o.pax) d.ops.push({ t: 'text', text: `${o.pax} tamu`, align: 'center' })
  if (o.cashier) d.ops.push({ t: 'text', text: `Kasir: ${o.cashier}`, align: 'center' })
  d.ops.push({ t: 'rule' })
  for (const l of o.lines) {
    d.ops.push({ t: 'text', text: `${l.qty}x ${l.name}`, bold: true })
    if (l.modifiers.length) d.ops.push({ t: 'text', text: `   - ${l.modifiers.join(', ')}` })
    if (l.note) d.ops.push({ t: 'text', text: `   * ${l.note}` })
  }
  d.ops.push({ t: 'rule' }, { t: 'feed', lines: 2 })
  return d
}

/** Tiket CO pesanan langsung, satu per stall yang punya item (Tahap K1). */
export function kitchenDocuments(o: OrderKitchen): { key: string; name: string | null; doc: PrintDocument }[] {
  return stationGroups(o.lines).map(g => ({ key: g.key, name: g.name, doc: kitchenDocument({ ...o, station: g.name, lines: g.lines }) }))
}
