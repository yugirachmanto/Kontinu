/**
 * Settlement: tipe dan label untuk layar back office. Aturannya ditegakkan database
 * (public.settlement_preview, settle_day, reopen_day).
 */
import { costGapReasonLabel, type CostGapReason } from './bom'
import type { OrderType } from './order-types'
import type { PaymentKind } from './payment-methods'
import type { VoidReason } from './void'

export type DayState = 'open' | 'settled' | 'reopened'

export const dayStateName: Record<DayState, string> = {
  open: 'Belum Settlement',
  settled: 'Sudah Settlement',
  reopened: 'Dibuka Ulang',
}

/** Sama dengan app.day_state di database. */
export const dayState = (day: { closed_at: string | null; reopened_at: string | null }): DayState =>
  day.closed_at === null ? 'open' : day.reopened_at === null ? 'settled' : 'reopened'

/** Void dari back office boleh selama hari belum di-Settlement atau sedang dibuka ulang. */
export const canVoidOn = (day: { closed_at: string | null; reopened_at: string | null }) => dayState(day) !== 'settled'

export type QueueStatus = 'pending' | 'unknown' | 'ok'

export interface ChecklistDevice {
  device_id: string
  number: number
  name: string | null
  status: QueueStatus
  pending: number | null
  failed: number | null
  reported_at: string | null
  last_closed_at: string | null
}

export interface Checklist {
  open_shifts: { shift_id: string; number: number; device_number: number }[]
  /** Meja yang masih terbuka di hari itu. Salinan Settlement lama tidak punya. */
  open_tables?: { table_order_id: string; table_name: string; opened_at: string }[]
  /** Meja yang masih Terisi atau Perlu Dibersihkan di outlet itu; hanya peringatan. Salinan lama tidak punya. */
  seated_tables?: { table_name: string; status: 'occupied' | 'cleaning' }[]
  devices: ChecklistDevice[]
  differences: { shift_id: string; number: number; difference: number }[]
  failed: number
  /** Ada shift terbuka atau antrean yang belum terkirim: Settlement ditolak. */
  blocked: boolean
  /** Ada perangkat yang belum melapor: Settlement perlu centang konfirmasi. */
  needs_confirm: boolean
  /** Ada selisih kas: catatan wajib. */
  needs_note: boolean
}

export interface SummaryShift {
  shift_id: string
  number: number
  device_number: number
  opened_at: string
  opened_by: string | null
  closed_at: string | null
  closed_by: string | null
  opening_cash: number
  expected_cash: number | null
  counted_cash: number | null
  difference: number | null
  conflict: boolean
}

/** Rumus di docs/keputusan-alur.md; Sementara memakai MDR perkiraan, Final dari Accounting. */
export interface SalesCollect {
  gross_sales: number
  discounts: number
  voids: number
  mdr_estimate: number
  sales_collect: number
  tax: number
  service: number
  revenue: number
  transactions: number
  pax: number
  /** Transaksi yang jumlah tamunya tercatat (penjualan dari perangkat lama bisa tanpa pax). */
  pax_transactions: number
  /** Sales Collect dari transaksi yang pax-nya tercatat; tidak ada sebelum migrasi sales_collect_pax. */
  pax_sales_collect?: number
}

/**
 * Rata-rata Sales Collect per tamu, hanya dari transaksi yang pax-nya tercatat.
 * Kosong (null) bila belum ada pax, supaya tidak terbaca Rp0 per tamu.
 */
export function averagePerPax(
  r: Pick<SalesCollect, 'sales_collect' | 'transactions' | 'pax' | 'pax_transactions' | 'pax_sales_collect'>,
): number | null {
  if (r.pax <= 0) return null
  // Data lama tanpa pax_sales_collect: hanya aman bila semua transaksi punya pax.
  const base = r.pax_sales_collect ?? (r.pax_transactions === r.transactions ? r.sales_collect : null)
  return base === null ? null : Math.round(base / r.pax)
}

export interface DaySummary {
  /** Ringkasan sebelum Tahap C1 tidak punya ini. */
  sales_collect?: SalesCollect
  sales_collect_status?: 'sementara' | 'final'
  receipts: number
  receipts_voided: number
  gross: number
  discount: number
  net: number
  service: number
  tax: number
  total: number
  received: number
  refunded: number
  compliments: { lines: number; value: number; cost: number; without_cost: number }
  by_order_type: { order_type: OrderType; channel_id: string | null; channel_name: string | null; receipts: number; total: number }[]
  by_method: { method_id: string; name: string; kind: PaymentKind; received: number; refunded: number; net: number }[]
  voids: { count: number; full: number; partial: number; refund: number; by_reason: { reason: VoidReason; count: number }[] }
  shifts: SummaryShift[]
  cash_difference: number
  flags: { price_mismatch: number; approval_issue: number; conflict_shifts: number; late_voids: number }
}

export interface SettlementPreview {
  day_id: string
  business_date: string
  state: DayState
  late_data: boolean
  checklist: Checklist
  summary: DaySummary
}

/** Keterangan status antrean satu perangkat di daftar syarat. */
export function queueStatusText(device: Pick<ChecklistDevice, 'status' | 'pending'>): string {
  if (device.status === 'pending') return `${device.pending ?? 0} kiriman belum terkirim`
  if (device.status === 'unknown') return 'Belum melapor sejak shift terakhirnya ditutup'
  return 'Antrean kosong'
}

/**
 * Hari yang dibuka bila belum dipilih: hari tertua yang belum di-Settlement atau sedang
 * dibuka ulang (yang perlu dikerjakan), kalau tidak ada, hari terbaru.
 * `days` urut dari yang terbaru.
 */
export function defaultDay<T extends { closed_at: string | null; reopened_at: string | null }>(days: readonly T[]): T | undefined {
  const pending = days.filter(d => dayState(d) !== 'settled')
  return pending.at(-1) ?? days[0]
}

/**
 * Tombol Buka Ulang hanya untuk hari terakhir yang sudah di-Settlement. Batas 7 hari
 * diperiksa database. `days` urut dari yang terbaru.
 */
export function isLatestSettled<T extends { id: string; closed_at: string | null }>(days: readonly T[], dayId: string): boolean {
  return days.find(d => d.closed_at !== null)?.id === dayId
}

/** Selisih kas bertanda: "+Rp 5.000", "−Rp 2.000", "Rp 0". */
export function signed(amount: number, format: (n: number) => string): string {
  return amount > 0 ? `+${format(amount)}` : amount < 0 ? `−${format(-amount)}` : format(0)
}

/**
 * Hasil `day_cost_gaps`: baris terjual di hari itu yang belum bisa diberi HPP, dengan alasannya
 * (tahap I2: belum ada BoM, atau ada bahan tanpa harga awal).
 */
export interface DayCostGaps {
  lines: number
  lines_without_cost: number
  items: { menu_item_id: string; name: string; qty: number; amount: number; reason?: CostGapReason }[]
}

/**
 * Kalimat peringatan HPP di Settlement; kosong bila semua baris punya HPP. Hanya peringatan:
 * Settlement tetap boleh, tapi laba dan jurnal HPP hari itu belum lengkap.
 */
export function costGapText(gaps: DayCostGaps | null | undefined, max = 5): string {
  if (!gaps || gaps.items.length === 0) return ''
  const names = gaps.items.slice(0, max).map(i => (i.reason ? `${i.name} (${costGapReasonLabel[i.reason]})` : i.name))
  const more = gaps.items.length - names.length
  return `${gaps.items.length} menu terjual tanpa HPP: ${names.join(', ')}${more > 0 ? `, dan ${more} lainnya` : ''}.`
}

/** Path foto serah terima uang di Storage privat: satu foto per versi Settlement. */
export const handoverPath = (business: string, outlet: string, day: string, version: number) => `${business}/${outlet}/${day}/${version}.jpg`
export const HANDOVER_BUCKET = 'settlement-handover'
