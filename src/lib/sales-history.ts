/**
 * Riwayat penjualan: struk yang sudah dibayar, untuk kasir (shift berjalan) dan kantor belakang.
 * Hanya membaca; hak lihat ditegakkan RLS (izin Lihat Penjualan).
 */
import type { PaymentKind } from './payment-methods'
import { orderTypeName, type OrderType } from './sale'
import type { VoidReason, VoidSource } from './void'

/** Kolom untuk supabase.from('bills').select(...). orders!inner supaya bisa disaring per shift. */
export const billSelect =
  'id, order_id, number, paid_at, gross, discount, net, service, tax, total, cash_rounding, void_status, ' +
  'orders!inner(order_type, queue_number, channel_order_ref, shift_id, offline, price_mismatch, approval_issue, order_discount, ' +
  'tax_bps, tax_included, service_bps, service_included, service_taxable, cash_rounding_step, sales_channels(name), ' +
  'sale_adjustments(order_item_id, kind, mode, value, amount, compliment_type_name, reason, approval, approved_by_name, approval_valid), ' +
  'order_items(id, line_no, name, qty, voided_qty, unit_price, modifiers_price, line_total, discount, compliment, note, order_item_modifiers(group_name, name, extra_price))), ' +
  'payments(method_id, kind, method_name, amount, tendered, change), ' +
  'voids!voids_business_id_bill_id_fkey(id, kind, reason, made, note, source, approval, approved_by_name, approval_valid, voided_at, offline, ' +
  'after_settlement, before_total, after_total, refund, refund_rounding, ' +
  'refunds!refunds_business_id_void_id_fkey(method_id, kind, method_name, amount, shift_id), ' +
  'void_lines!void_lines_business_id_void_id_fkey(order_item_id, qty, amount))'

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
  /** Sudah di-void. */
  voided_qty: number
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
  method_id: string
  kind: PaymentKind
  method_name: string
  amount: number
  tendered: number | null
  change: number | null
}

export interface SaleRefund {
  method_id: string
  kind: PaymentKind
  method_name: string
  amount: number
  /** Tunai dari laci shift ini; kosong untuk non-tunai dan void dari back office. */
  shift_id: string | null
}

/** Void yang tercatat untuk satu struk. */
export interface SaleVoid {
  id: string
  kind: 'full' | 'partial'
  reason: VoidReason
  /** Porsinya sudah dibuat saat di-void. */
  made: boolean
  note: string | null
  /** device: dari tablet kasir; office: dari back office. */
  source: 'device' | 'office'
  approval: 'own' | 'pin'
  approved_by_name: string | null
  approval_valid: boolean
  voided_at: string
  offline: boolean
  after_settlement: boolean
  before_total: number
  after_total: number
  refund: number
  refund_rounding: number
  refunds: SaleRefund[]
  lines: { order_item_id: string; qty: number; amount: number }[]
}

export type VoidStatus = 'none' | 'partial' | 'full'

export interface SaleBill {
  id: string
  order_id: string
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
  void_status: VoidStatus
  /** Void urut waktu, yang pertama dulu. */
  voids: SaleVoid[]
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
  service_taxable: boolean
  cash_rounding_step: number
  items: SoldItem[]
  payments: SalePayment[]
}

type OrderFields =
  | 'order_type' | 'channel_name' | 'channel_order_ref' | 'queue_number' | 'shift_id' | 'offline' | 'price_mismatch'
  | 'approval_issue' | 'order_discount' | 'order_adjustment' | 'tax_bps' | 'tax_included' | 'service_bps' | 'service_included' | 'items'
  | 'service_taxable' | 'cash_rounding_step' | 'voids' | 'void_status' | 'order_id'

type RawVoid = Omit<SaleVoid, 'lines' | 'refunds'> & { refunds?: SaleRefund[] | null; void_lines?: SaleVoid['lines'] | null }

interface RawBill extends Omit<SaleBill, OrderFields> {
  order_id?: string
  void_status?: VoidStatus
  voids?: RawVoid[] | null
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
    service_taxable?: boolean
    cash_rounding_step?: number
    sales_channels: { name: string } | null
    sale_adjustments?: SaleAdjustment[] | null
    order_items: (Omit<SoldItem, 'modifiers' | 'adjustment' | 'voided_qty'> & { voided_qty?: number; order_item_modifiers: SoldModifier[] | null })[] | null
  }
}

/** Ubah baris hasil billSelect menjadi bentuk datar, item urut nomor baris. */
export function toSaleBill(row: unknown): SaleBill {
  const raw = row as RawBill
  const o = raw.orders
  const adjustments = o.sale_adjustments ?? []
  return {
    id: raw.id,
    order_id: raw.order_id ?? '',
    number: raw.number,
    paid_at: raw.paid_at,
    gross: raw.gross,
    net: raw.net,
    service: raw.service,
    tax: raw.tax,
    total: raw.total,
    discount: raw.discount ?? 0,
    cash_rounding: raw.cash_rounding,
    void_status: raw.void_status ?? 'none',
    voids: (raw.voids ?? [])
      .map(({ refunds, void_lines, ...v }) => ({ ...v, refunds: refunds ?? [], lines: void_lines ?? [] }))
      .sort((a, b) => a.voided_at.localeCompare(b.voided_at)),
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
    service_taxable: o.service_taxable ?? true,
    cash_rounding_step: o.cash_rounding_step ?? 1,
    items: (o.order_items ?? [])
      .map(({ order_item_modifiers, ...item }) => ({
        ...item,
        voided_qty: item.voided_qty ?? 0,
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

/** Uang yang sudah dikembalikan karena void. */
export const refundedOf = (bill: Pick<SaleBill, 'voids'>) => bill.voids.reduce((sum, v) => sum + v.refund, 0)

/** Total struk setelah void terakhir. */
export const currentTotal = (bill: Pick<SaleBill, 'total' | 'voids'>) => bill.voids.at(-1)?.after_total ?? bill.total

export const voidStatusName: Record<VoidStatus, string> = { none: '', partial: 'Void Sebagian', full: 'Void' }

/** "Izin sendiri", "PIN Budi". */
export const voidApprovalLabel = (v: Pick<SaleVoid, 'approval' | 'approved_by_name'>) =>
  v.approval === 'own' ? 'Izin sendiri' : `PIN ${v.approved_by_name ?? 'penyetuju'}`

/** Struk dari server sebagai bahan void. Item berkunci nomor baris, sama dengan antrean tablet. */
export function sourceFromBill(bill: SaleBill): VoidSource {
  const discountOf = (a: SaleAdjustment | null) =>
    a && a.kind === 'discount' && a.mode && a.value !== null ? { mode: a.mode, value: a.value } : null
  return {
    ref: { bill_id: bill.id },
    order_id: bill.order_id,
    number: bill.number,
    online: bill.order_type === 'online',
    tax_bps: bill.tax_bps,
    tax_included: bill.tax_included,
    service_bps: bill.service_bps,
    service_included: bill.service_included,
    service_taxable: bill.service_taxable,
    cash_rounding_step: bill.cash_rounding_step,
    lines: bill.items.map(i => ({
      key: `#${i.line_no}`,
      ref: { order_item_id: i.id },
      name: i.name,
      qty: i.qty,
      voided: i.voided_qty,
      unit: i.unit_price + i.modifiers_price,
      compliment: i.compliment,
      discount: discountOf(i.adjustment),
    })),
    order_discount: discountOf(bill.order_adjustment),
    payments: bill.payments.filter(p => p.amount > 0).map(p => ({ method_id: p.method_id, name: p.method_name, kind: p.kind, amount: p.amount })),
    refunded: bill.voids.flatMap(v => v.refunds.map(r => ({ method_id: r.method_id, amount: r.amount }))),
  }
}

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
  /** Dikembalikan karena void. */
  refunded: number
  /** Diterima dikurangi yang dikembalikan. */
  net: number
  /** Per metode bayar setelah pengembalian, terbesar dulu. */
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
    for (const r of bill.voids.flatMap(v => v.refunds)) {
      const key = `${r.kind}|${r.method_name}`
      const found = methods.get(key)
      if (found) found.amount -= r.amount
      else methods.set(key, { name: r.method_name, kind: r.kind, amount: -r.amount })
    }
  }
  const total = bills.reduce((sum, b) => sum + b.total, 0)
  const rounding = bills.reduce((sum, b) => sum + b.cash_rounding, 0)
  const refunded = bills.reduce((sum, b) => sum + refundedOf(b), 0)
  return {
    count: bills.length,
    total,
    rounding,
    received: total + rounding,
    refunded,
    net: total + rounding - refunded,
    byMethod: [...methods.values()]
      .filter(m => m.amount !== 0)
      .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'id')),
  }
}

/** Tarif basis poin untuk tampilan: 1000 → "10%", 1050 → "10,5%". */
export const formatRate = (bps: number) => `${(bps / 100).toLocaleString('id-ID', { maximumFractionDigits: 2 })}%`
