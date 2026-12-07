/**
 * Riwayat penjualan: struk yang sudah dibayar, untuk kasir (shift berjalan) dan kantor belakang.
 * Hanya membaca; hak lihat ditegakkan RLS (izin Lihat Penjualan).
 */
import type { PaymentKind } from './payment-methods'
import { orderTypeName, type OrderType } from './sale'

/** Kolom untuk supabase.from('bills').select(...). orders!inner supaya bisa disaring per shift. */
export const billSelect =
  'id, number, paid_at, gross, net, service, tax, total, cash_rounding, ' +
  'orders!inner(order_type, queue_number, channel_order_ref, shift_id, offline, price_mismatch, tax_bps, tax_included, service_bps, service_included, ' +
  'sales_channels(name), ' +
  'order_items(line_no, name, qty, unit_price, modifiers_price, line_total, note, order_item_modifiers(group_name, name, extra_price))), ' +
  'payments(kind, method_name, amount, tendered, change)'

export interface SoldModifier {
  group_name: string
  name: string
  extra_price: number
}

export interface SoldItem {
  line_no: number
  name: string
  qty: number
  unit_price: number
  modifiers_price: number
  line_total: number
  note: string | null
  modifiers: SoldModifier[]
}

export interface SalePayment {
  kind: PaymentKind
  method_name: string
  amount: number
  tendered: number | null
  change: number | null
}

export interface SaleBill {
  id: string
  number: string
  paid_at: string
  gross: number
  net: number
  service: number
  tax: number
  total: number
  cash_rounding: number
  order_type: OrderType
  channel_name: string | null
  channel_order_ref: string | null
  queue_number: number | null
  shift_id: string
  /** Terkirim susulan dari antrean offline. */
  offline: boolean
  /** Harga atau pengaturan di tablet berbeda dengan server saat terkirim. */
  price_mismatch: boolean
  tax_bps: number
  tax_included: boolean
  service_bps: number
  service_included: boolean
  items: SoldItem[]
  payments: SalePayment[]
}

interface RawBill extends Omit<SaleBill, 'order_type' | 'channel_name' | 'channel_order_ref' | 'queue_number' | 'shift_id' | 'offline' | 'price_mismatch' | 'tax_bps' | 'tax_included' | 'service_bps' | 'service_included' | 'items'> {
  orders: {
    order_type: OrderType
    queue_number: number | null
    channel_order_ref: string | null
    shift_id: string
    offline?: boolean
    price_mismatch?: boolean
    tax_bps: number
    tax_included: boolean
    service_bps: number
    service_included: boolean
    sales_channels: { name: string } | null
    order_items: (Omit<SoldItem, 'modifiers'> & { order_item_modifiers: SoldModifier[] | null })[] | null
  }
}

/** Ubah baris hasil billSelect menjadi bentuk datar, item urut nomor baris. */
export function toSaleBill(row: unknown): SaleBill {
  const raw = row as RawBill
  const o = raw.orders
  return {
    id: raw.id,
    number: raw.number,
    paid_at: raw.paid_at,
    gross: raw.gross,
    net: raw.net,
    service: raw.service,
    tax: raw.tax,
    total: raw.total,
    cash_rounding: raw.cash_rounding,
    order_type: o.order_type,
    channel_name: o.sales_channels?.name ?? null,
    channel_order_ref: o.channel_order_ref,
    queue_number: o.queue_number,
    shift_id: o.shift_id,
    offline: o.offline === true,
    price_mismatch: o.price_mismatch === true,
    tax_bps: o.tax_bps,
    tax_included: o.tax_included,
    service_bps: o.service_bps,
    service_included: o.service_included,
    items: (o.order_items ?? [])
      .map(({ order_item_modifiers, ...item }) => ({ ...item, modifiers: order_item_modifiers ?? [] }))
      .sort((a, b) => a.line_no - b.line_no),
    payments: raw.payments ?? [],
  }
}

/** Uang yang benar-benar diterima untuk satu struk: total ditambah pembulatan tunai (nol atau negatif). */
export const received = (bill: Pick<SaleBill, 'total' | 'cash_rounding'>) => bill.total + bill.cash_rounding

/** "Makan di Tempat", atau "GoFood" untuk pesanan online. */
export const orderLabel = (bill: Pick<SaleBill, 'order_type' | 'channel_name'>) =>
  bill.order_type === 'online' && bill.channel_name ? bill.channel_name : orderTypeName[bill.order_type]

/** "Tunai", "Tunai + QRIS". */
export const paymentLabel = (bill: Pick<SaleBill, 'payments'>) =>
  bill.payments.filter(p => p.amount > 0).map(p => p.method_name).join(' + ') || '—'

export interface MethodTotal {
  name: string
  kind: PaymentKind
  amount: number
}

export interface SalesSummary {
  count: number
  /** Jumlah total struk sebelum pembulatan tunai. */
  total: number
  /** Jumlah pembulatan tunai, nol atau negatif. */
  rounding: number
  /** Uang diterima: total + pembulatan = jumlah semua pembayaran. */
  received: number
  /** Per metode bayar, terbesar dulu. */
  byMethod: MethodTotal[]
}

export function summarize(bills: readonly SaleBill[]): SalesSummary {
  const methods = new Map<string, MethodTotal>()
  for (const bill of bills) {
    for (const p of bill.payments) {
      if (p.amount <= 0) continue
      const key = `${p.kind}|${p.method_name}`
      const found = methods.get(key)
      if (found) found.amount += p.amount
      else methods.set(key, { name: p.method_name, kind: p.kind, amount: p.amount })
    }
  }
  const total = bills.reduce((sum, b) => sum + b.total, 0)
  const rounding = bills.reduce((sum, b) => sum + b.cash_rounding, 0)
  return {
    count: bills.length,
    total,
    rounding,
    received: total + rounding,
    byMethod: [...methods.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'id')),
  }
}

/** Tarif basis poin untuk tampilan: 1000 → "10%", 1050 → "10,5%". */
export const formatRate = (bps: number) => `${(bps / 100).toLocaleString('id-ID', { maximumFractionDigits: 2 })}%`
