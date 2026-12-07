/**
 * Riwayat penjualan: struk yang sudah dibayar, untuk kasir (shift berjalan) dan kantor belakang.
 * Hanya membaca; hak lihat ditegakkan RLS (izin Lihat Penjualan).
 */
import type { PaymentKind } from './payment-methods'
import { orderTypeName, type OrderType } from './sale'

/** Kolom untuk supabase.from('bills').select(...). orders!inner supaya bisa disaring per shift. */
export const billSelect =
  'id, number, paid_at, gross, discount, net, service, tax, total, cash_rounding, ' +
  'orders!inner(order_type, queue_number, channel_order_ref, shift_id, offline, price_mismatch, approval_issue, order_discount, ' +
  'tax_bps, tax_included, service_bps, service_included, sales_channels(name), ' +
  'sale_adjustments(order_item_id, kind, mode, value, amount, compliment_type_name, reason, approval, approved_by_name, approval_valid), ' +
  'order_items(id, line_no, name, qty, unit_price, modifiers_price, line_total, discount, compliment, note, order_item_modifiers(group_name, name, extra_price))), ' +
  'payments(kind, method_name, amount, tendered, change)'

export interface SoldModifier {
  group_name: string
  name: string
  extra_price: number
}

/** Diskon atau compliment yang tercatat, dengan persetujuannya. */
export interface SaleAdjustment {
  order_item_id: string | null
  kind: 'discount' | 'compliment'
  mode: 'percent' | 'amount' | null
  value: number | null
  amount: number
  compliment_type_name: string | null
  reason: string
  /** own: izin kasir sendiri; limit: dalam batas outlet; pin: PIN penyetuju. */
  approval: 'own' | 'limit' | 'pin'
  approved_by_name: string | null
  /** Tidak sah lagi saat penjualan susulan terkirim; perlu dicek. */
  approval_valid: boolean
}

export interface SoldItem {
  id: string
  line_no: number
  name: string
  qty: number
  unit_price: number
  modifiers_price: number
  /** Harga x jumlah, sebelum diskon. */
  line_total: number
  discount: number
  compliment: boolean
  note: string | null
  modifiers: SoldModifier[]
  adjustment: SaleAdjustment | null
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
  /** Diskon baris + diskon pesanan. */
  discount: number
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
  /** Persetujuan diskon atau compliment penjualan susulan tidak lagi sah saat terkirim. */
  approval_issue: boolean
  order_discount: number
  /** Diskon seluruh pesanan, bila ada. */
  order_adjustment: SaleAdjustment | null
  tax_bps: number
  tax_included: boolean
  service_bps: number
  service_included: boolean
  items: SoldItem[]
  payments: SalePayment[]
}

type OrderFields =
  | 'order_type' | 'channel_name' | 'channel_order_ref' | 'queue_number' | 'shift_id' | 'offline' | 'price_mismatch'
  | 'approval_issue' | 'order_discount' | 'order_adjustment' | 'tax_bps' | 'tax_included' | 'service_bps' | 'service_included' | 'items'

interface RawBill extends Omit<SaleBill, OrderFields> {
  orders: {
    order_type: OrderType
    queue_number: number | null
    channel_order_ref: string | null
    shift_id: string
    offline?: boolean
    price_mismatch?: boolean
    approval_issue?: boolean
    order_discount?: number
    tax_bps: number
    tax_included: boolean
    service_bps: number
    service_included: boolean
    sales_channels: { name: string } | null
    sale_adjustments?: SaleAdjustment[] | null
    order_items: (Omit<SoldItem, 'modifiers' | 'adjustment'> & { order_item_modifiers: SoldModifier[] | null })[] | null
  }
}

/** Ubah baris hasil billSelect menjadi bentuk datar, item urut nomor baris. */
export function toSaleBill(row: unknown): SaleBill {
  const raw = row as RawBill
  const o = raw.orders
  const adjustments = o.sale_adjustments ?? []
  return {
    id: raw.id,
    number: raw.number,
    paid_at: raw.paid_at,
    gross: raw.gross,
    net: raw.net,
    service: raw.service,
    tax: raw.tax,
    total: raw.total,
    discount: raw.discount ?? 0,
    cash_rounding: raw.cash_rounding,
    order_type: o.order_type,
    channel_name: o.sales_channels?.name ?? null,
    channel_order_ref: o.channel_order_ref,
    queue_number: o.queue_number,
    shift_id: o.shift_id,
    offline: o.offline === true,
    price_mismatch: o.price_mismatch === true,
    approval_issue: o.approval_issue === true,
    order_discount: o.order_discount ?? 0,
    order_adjustment: adjustments.find(a => a.order_item_id === null) ?? null,
    tax_bps: o.tax_bps,
    tax_included: o.tax_included,
    service_bps: o.service_bps,
    service_included: o.service_included,
    items: (o.order_items ?? [])
      .map(({ order_item_modifiers, ...item }) => ({
        ...item,
        discount: item.discount ?? 0,
        compliment: item.compliment === true,
        modifiers: order_item_modifiers ?? [],
        adjustment: adjustments.find(a => a.order_item_id === item.id) ?? null,
      }))
      .sort((a, b) => a.line_no - b.line_no),
    payments: raw.payments ?? [],
  }
}

/** Uang yang benar-benar diterima untuk satu struk: total ditambah pembulatan tunai (nol atau negatif). */
export const received = (bill: Pick<SaleBill, 'total' | 'cash_rounding'>) => bill.total + bill.cash_rounding

/** "Makan di Tempat", atau "GoFood" untuk pesanan online. */
export const orderLabel = (bill: Pick<SaleBill, 'order_type' | 'channel_name'>) =>
  bill.order_type === 'online' && bill.channel_name ? bill.channel_name : orderTypeName[bill.order_type]

/** Struk ini memuat diskon atau compliment. */
export const hasDiscount = (bill: Pick<SaleBill, 'discount'>) => bill.discount > 0
export const hasCompliment = (bill: Pick<SaleBill, 'items'>) => bill.items.some(i => i.compliment)

/** "Diskon 10%", "Diskon Rp5.000", atau nama jenis compliment. */
export function adjustmentLabel(a: Pick<SaleAdjustment, 'kind' | 'mode' | 'value' | 'compliment_type_name'>): string {
  if (a.kind === 'compliment') return a.compliment_type_name ?? 'Compliment'
  return a.mode === 'percent' ? `Diskon ${formatRate(a.value ?? 0)}` : `Diskon Rp${(a.value ?? 0).toLocaleString('id-ID')}`
}

/** Siapa yang menyetujui, untuk rincian struk. */
export function approvalLabel(a: Pick<SaleAdjustment, 'approval' | 'approved_by_name'>): string {
  if (a.approval === 'limit') return 'Dalam batas outlet'
  if (a.approval === 'own') return 'Izin kasir sendiri'
  return `PIN ${a.approved_by_name ?? 'penyetuju'}`
}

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
