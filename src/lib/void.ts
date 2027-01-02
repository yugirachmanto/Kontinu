/**
 * Void penjualan: hitungan di layar sebelum dikirim. Server menghitung ulang semuanya
 * (app.apply_void, app.order_state) dan menolak bila pengembalian di layar berbeda.
 *
 * Satu struk bisa datang dari server (Riwayat, back office) atau dari antrean tablet
 * (penjualan yang belum atau baru terkirim). Keduanya diubah ke VoidSource dulu.
 */
import { calculateTotals, type OrderLine } from '../domain/bill'
import type { Entry, SaleMeta } from './outbox'
import type { PaymentKind } from './payment-methods'
import type { DiscountMode } from './sale'

export const voidReasons = ['wrong_input', 'customer_cancel', 'complaint', 'other'] as const
export type VoidReason = (typeof voidReasons)[number]

export const voidReasonName: Record<VoidReason, string> = {
  wrong_input: 'Salah Input',
  customer_cancel: 'Pelanggan Batal',
  complaint: 'Komplain',
  other: 'Lainnya',
}

/** Jawaban awal "Sudah Dibuat?" menurut alasan; null = kasir harus memilih. */
export const madeDefault = (reason: VoidReason | null): boolean | null =>
  reason === 'complaint' ? true : reason === 'wrong_input' ? false : null

export interface VoidDiscount {
  mode: DiscountMode
  value: number
}

export interface VoidLine {
  /** "#<nomor baris>": sama untuk struk dari server dan dari antrean tablet. */
  key: string
  ref: { order_item_id: string } | { line_no: number }
  name: string
  qty: number
  /** Sudah di-void sebelumnya. */
  voided: number
  /** Harga satu porsi termasuk pilihan tambahan. */
  unit: number
  compliment: boolean
  discount: VoidDiscount | null
}

export interface VoidPayment {
  method_id: string
  name: string
  kind: PaymentKind
  amount: number
}

export interface VoidSource {
  ref: { bill_id: string } | { order_id: string }
  /** ID pesanan, untuk mencocokkan void di antrean tablet. */
  order_id: string
  number: string
  online: boolean
  tax_bps: number
  tax_included: boolean
  service_bps: number
  service_included: boolean
  service_taxable: boolean
  cash_rounding_step: number
  lines: VoidLine[]
  order_discount: VoidDiscount | null
  /** Uang diterima per metode. */
  payments: VoidPayment[]
  /** Sudah dikembalikan per metode. */
  refunded: { method_id: string; amount: number }[]
}

export interface OrderState {
  gross: number
  discount: number
  net: number
  service: number
  tax: number
  total: number
}

const cut = (base: number, d: VoidDiscount | null) =>
  !d ? 0 : d.mode === 'percent' ? Math.floor((base * d.value) / 10_000) : Math.min(d.value, base)

/** Sisa jumlah satu baris setelah void sebelumnya dan yang akan di-void. */
export const remaining = (line: VoidLine, voiding: Readonly<Record<string, number>> = {}) =>
  line.qty - line.voided - (voiding[line.key] ?? 0)

/**
 * Total pesanan bila jumlah di "voiding" ikut dibatalkan. Cermin app.order_state: diskon persen
 * dihitung ulang dari sisa, diskon rupiah dipotong bila melebihi sisa, compliment tidak ditagih.
 */
export function orderState(src: VoidSource, voiding: Readonly<Record<string, number>> = {}): OrderState {
  const lines: OrderLine[] = []
  for (const l of src.lines) {
    const left = remaining(l, voiding)
    if (l.compliment || left <= 0) continue
    lines.push({ id: l.key, qty: left, unitPrice: l.unit, discount: cut(l.unit * left, l.discount) })
  }
  const base = lines.reduce((sum, l) => sum + l.unitPrice * l.qty - (l.discount ?? 0), 0)
  const t = calculateTotals(
    lines,
    {
      taxBps: src.tax_bps,
      serviceBps: src.service_bps,
      taxIncluded: src.tax_included,
      serviceIncluded: src.service_included,
      serviceTaxable: src.service_taxable,
      roundingStep: 1,
      roundingMode: 'down',
    },
    cut(base, src.order_discount),
  )
  return { gross: t.gross, discount: t.discount, net: t.net, service: t.service, tax: t.tax, total: t.total }
}

const sum = (xs: readonly { amount: number }[]) => xs.reduce((s, x) => s + x.amount, 0)

/** Uang yang masih bisa dikembalikan: dibayar dikurangi yang sudah dikembalikan. */
export const refundable = (src: VoidSource) => sum(src.payments) - sum(src.refunded)

export interface VoidPlan {
  /** Semua sisa item ikut di-void. */
  full: boolean
  before: OrderState
  after: OrderState
  /** Yang harus dikembalikan sebelum pembulatan tunai. */
  due: number
}

/** voiding kosong berarti semua sisa item. Cermin app.apply_void. */
export function voidPlan(src: VoidSource, voiding: Readonly<Record<string, number>> = {}): VoidPlan {
  const all = Object.keys(voiding).length === 0
  const take = all ? Object.fromEntries(src.lines.map(l => [l.key, remaining(l)])) : voiding
  const full = src.lines.every(l => remaining(l, take) <= 0)
  const before = orderState(src)
  const after = orderState(src, take)
  const left = refundable(src)
  return { full, before, after, due: full ? left : Math.min(before.total - after.total, left) }
}

export interface RefundOption {
  method_id: string
  name: string
  kind: PaymentKind
}

/**
 * Metode yang boleh dipakai untuk mengembalikan "due" dalam satu metode: tunai (kecuali pesanan
 * online), non-tunai hanya metode yang dipakai struk ini dan cukup sisanya. Pesanan online hanya
 * lewat kanal. Di outlet yang menonaktifkan Tunai, tunai hanya bila struk ini dibayar tunai.
 */
export function refundOptions(src: VoidSource, due: number, cash: RefundOption | null, cashEnabled = true): RefundOption[] {
  const left = new Map<string, number>()
  for (const p of src.payments) left.set(p.method_id, (left.get(p.method_id) ?? 0) + p.amount)
  for (const r of src.refunded) left.set(r.method_id, (left.get(r.method_id) ?? 0) - r.amount)
  const used = [...new Map(src.payments.map(p => [p.method_id, p])).values()]
  if (src.online) return used.filter(p => p.kind === 'channel').map(({ method_id, name, kind }) => ({ method_id, name, kind }))
  const nonCash = used
    .filter(p => p.kind !== 'cash' && p.kind !== 'channel' && (left.get(p.method_id) ?? 0) >= due)
    .map(({ method_id, name, kind }) => ({ method_id, name, kind }))
  const cashAllowed = cash && (cashEnabled || src.payments.some(p => p.kind === 'cash'))
  return [...(cashAllowed ? [cash] : []), ...nonCash]
}

export interface RefundEntry {
  refunds: { method_id: string; amount: number }[]
  /** Yang benar-benar diserahkan. */
  given: number
  /** Pembulatan tunai, nol atau negatif. */
  rounding: number
}

/** Pengembalian lewat satu metode. Tunai dibulatkan ke bawah menurut pembulatan tunai pesanan. */
export function refundWith(src: VoidSource, due: number, method: RefundOption): RefundEntry {
  if (method.kind !== 'cash') return { refunds: due > 0 ? [{ method_id: method.method_id, amount: due }] : [], given: due, rounding: 0 }
  const step = Math.max(src.cash_rounding_step, 1)
  const given = due - (due % step)
  return { refunds: given > 0 ? [{ method_id: method.method_id, amount: given }] : [], given, rounding: given - due }
}

/** Ringkasan void untuk antrean tablet dan hitung kas. */
export interface VoidMeta {
  order_id: string
  bill_number: string
  kind: 'full' | 'partial'
  refund: number
  /** Tunai yang keluar dari laci shift ini. */
  cash: number
  method: string
  reason: VoidReason
  voided_at: string
  /** Jumlah yang di-void per kunci baris. */
  lines: Record<string, number>
}

export const isVoidMeta = (meta: Entry['meta']): meta is VoidMeta => !!meta && 'reason' in meta && 'order_id' in meta

interface SalePayloadItem {
  qty: number
  unit_price: number
  modifier_prices?: Record<string, number>
  discount?: VoidDiscount
  compliment?: unknown
}

interface SalePayload {
  id: string
  order_type: 'dine_in' | 'takeaway' | 'online'
  items: SalePayloadItem[]
  order_discount?: VoidDiscount
  payments: { method_id: string; amount?: number; tendered?: number }[]
  charges: {
    tax_bps: number
    tax_included: boolean
    service_bps: number
    service_included: boolean
    service_taxable: boolean
    cash_rounding_step: number
  }
}

/**
 * Struk dari antrean tablet: penjualan shift ini, terkirim atau belum. Void sebelumnya di
 * antrean (yang tidak ditolak) ikut dihitung. Nama item dari daftar menu tablet.
 */
export function sourceFromEntry(entry: Entry, entries: readonly Entry[], methods: readonly RefundOption[]): VoidSource {
  const sale = entry.payload as unknown as SalePayload
  const meta = entry.meta as SaleMeta
  const method = (id: string) => methods.find(m => m.method_id === id)
  const cash = methods.find(m => m.kind === 'cash')
  const channel = methods.find(m => m.kind === 'channel')
  const payments: VoidPayment[] =
    sale.order_type === 'online'
      ? channel && meta.total > 0
        ? [{ ...channel, amount: meta.total }]
        : []
      : [
          ...sale.payments.flatMap(p => {
            const m = method(p.method_id)
            return m && m.kind !== 'cash' && p.amount ? [{ ...m, amount: p.amount }] : []
          }),
          ...(cash && meta.cash > 0 ? [{ ...cash, amount: meta.cash }] : []),
        ]
  return withQueuedVoids(entries, {
    ref: { order_id: sale.id },
    order_id: sale.id,
    number: meta.bill_number,
    online: sale.order_type === 'online',
    ...sale.charges,
    lines: sale.items.map((item, i) => {
      const key = `#${i + 1}`
      return {
        key,
        ref: { line_no: i + 1 },
        name: meta.item_names?.[i] ?? `Item ${i + 1}`,
        qty: item.qty,
        voided: 0,
        unit: item.unit_price + Object.values(item.modifier_prices ?? {}).reduce((s, v) => s + v, 0),
        compliment: Boolean(item.compliment),
        discount: item.discount ? { mode: item.discount.mode, value: item.discount.value } : null,
      }
    }),
    order_discount: sale.order_discount ? { mode: sale.order_discount.mode, value: sale.order_discount.value } : null,
    payments,
    refunded: [],
  }, false)
}

/**
 * Tambahkan void di antrean tablet untuk pesanan ini. Struk dari server: hanya yang belum
 * terkirim (yang terkirim sudah ada di jumlah server). Struk dari antrean: semua yang tidak ditolak.
 */
export function withQueuedVoids(entries: readonly Entry[], src: VoidSource, fromServer: boolean): VoidSource {
  const queued = entries.filter(
    e =>
      e.kind === 'void' &&
      (fromServer ? e.status === 'pending' : e.status !== 'failed') &&
      isVoidMeta(e.meta) &&
      e.meta.order_id === src.order_id,
  )
  if (!queued.length) return src
  const voided: Record<string, number> = {}
  const refunded = [...src.refunded]
  for (const v of queued) {
    for (const [k, n] of Object.entries((v.meta as VoidMeta).lines)) voided[k] = (voided[k] ?? 0) + n
    refunded.push(...((v.payload.refunds as { method_id: string; amount: number }[] | undefined) ?? []))
  }
  return { ...src, lines: src.lines.map(l => ({ ...l, voided: l.voided + (voided[l.key] ?? 0) })), refunded }
}
