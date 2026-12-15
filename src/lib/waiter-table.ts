/**
 * Aksi meja dari HP pelayan dan tagihan sementara (Tahap P2). HP pelayan mengirim permintaan
 * (submit_table_action); tablet kasir yang memegang meja mengambilnya (waiter_sync),
 * menerapkannya sendiri dengan fungsi meja yang sudah ada, lalu melapor (finish_table_action).
 * Tablet juga melapor meja yang terbuka di tablet itu beserta pax, supaya HP pelayan melihatnya.
 * Lihat migrasi 20261215134618_waiter_table_actions dan docs/keputusan-alur.md.
 */
import { clampPax } from './customer'
import { cartTotals } from './sale'
import type { Seating, TableState } from './seating'
import { chargeRowOf, sentCart, type DiningTable, type LocalTableOrder, type SentLine, type TableCharges } from './table-order'

export type TableActionKind = 'seat' | 'pax' | 'move' | 'merge'
export type TableActionStatus = 'waiting' | 'applied' | 'rejected'

/** Permintaan aksi meja dari server (waiter_sync, submit_table_action, atau tabel waiter_table_actions). */
export interface TableAction {
  id: string
  kind: TableActionKind
  table_id: string
  table_name: string
  to_table_id: string | null
  to_table_name: string | null
  pax: number | null
  created_at: string
  status: TableActionStatus
  decided_at: string | null
  reject_reason: string | null
  waiter_name?: string
}

/** Meja yang terbuka di tablet kasir tersambung, dari waiter_status. */
export interface CashierTable {
  table_id: string
  table_order_id: string
  pax: number | null
  opened_at: string | null
  /** Meja ini digabung ke tagihan meja lain: meja utamanya. */
  merged_into_table_id: string | null
}

/** Laporan meja dari tablet: meja terbuka, dan meja yang digabung ke meja terbuka. */
export function deviceTables(orders: readonly LocalTableOrder[]) {
  const open = new Set(orders.filter(o => o.status === 'open').map(o => o.id))
  return orders
    .filter(o => o.status === 'open' || (o.status === 'merged' && o.merged_into && open.has(o.merged_into)))
    .map(o => ({
      table_order_id: o.id,
      table_id: o.table_id,
      pax: o.status === 'open' ? clampPax(o.pax ?? 1) : null,
      opened_at: o.opened_at,
      merged_into: o.status === 'merged' ? (o.merged_into ?? null) : null,
    }))
}

/**
 * Tagihan terbuka di tablet untuk satu meja: tagihan meja itu sendiri, atau tagihan meja utama
 * bila meja ini digabung (di tablet ini, atau menurut server).
 */
export function billOfTable(orders: readonly LocalTableOrder[], seats: ReadonlyMap<string, Seating>, tableId: string): LocalTableOrder | undefined {
  const isOpen = (id: string | null | undefined) => (id ? orders.find(o => o.id === id && o.status === 'open') : undefined)
  const own = orders.find(o => o.table_id === tableId && o.status === 'open')
  if (own) return own
  const merged = orders.find(o => o.table_id === tableId && o.status === 'merged' && isOpen(o.merged_into))
  if (merged) return isOpen(merged.merged_into)
  return isOpen(seats.get(tableId)?.open_table_order_id)
}

export type ActionPlan =
  | { ok: false; reason: string }
  | { ok: true; kind: 'seat'; table: DiningTable; pax: number }
  | { ok: true; kind: 'pax'; order: LocalTableOrder; pax: number }
  | { ok: true; kind: 'move'; order: LocalTableOrder; to: DiningTable }
  | { ok: true; kind: 'merge'; from: LocalTableOrder; into: LocalTableOrder }

export interface ActionContext {
  tables: readonly DiningTable[]
  orders: readonly LocalTableOrder[]
  seats: ReadonlyMap<string, Seating>
  stateOf: (table: DiningTable) => TableState
  /** Tagihan yang sedang dibuka di layar kasir. */
  activeIds: readonly string[]
  /** Kasir sedang di layar Bayar untuk tagihan yang dibuka. */
  paying: boolean
  /** Ada kiriman di antrean tablet yang belum terkirim, atau shift belum tercatat di server. */
  queueBusy: boolean
  dineIn: boolean
}

const no = (reason: string): ActionPlan => ({ ok: false, reason })

/**
 * Keputusan tablet untuk satu permintaan pelayan. Ditolak bila antrean belum terkirim, meja
 * sedang dibayar, atau keadaan meja di tablet tidak sesuai; gabung juga ditolak bila salah satu
 * tagihannya sedang dibuka di layar kasir (isi keranjang kasir akan tertimpa).
 */
export function planTableAction(a: TableAction, c: ActionContext): ActionPlan {
  if (c.queueBusy) return no('Antrean tablet kasir belum terkirim. Coba lagi sebentar.')
  const table = c.tables.find(t => t.id === a.table_id)
  if (!table) return no(`Meja ${a.table_name} tidak ada di tablet kasir. Minta kasir memuat ulang.`)
  const paying = (o: LocalTableOrder) => c.paying && c.activeIds.includes(o.id)
  const bill = billOfTable(c.orders, c.seats, table.id)

  if (a.kind === 'seat') {
    if (!c.dineIn) return no('Makan di Tempat tidak aktif di outlet ini.')
    const state = c.stateOf(table)
    if (state === 'cleaning') return no(`Meja ${table.name} belum ditandai siap. Tandai Meja Siap dulu.`)
    if (state !== 'free' || bill) return no(`Meja ${table.name} sudah terisi.`)
    return { ok: true, kind: 'seat', table, pax: clampPax(a.pax ?? 1) }
  }

  if (!bill) return no(`Meja ${table.name} tidak terbuka di tablet kasir.`)
  if (paying(bill)) return no(`Meja ${bill.table_name} sedang dibayar di kasir.`)

  if (a.kind === 'pax') return { ok: true, kind: 'pax', order: bill, pax: clampPax(a.pax ?? 1) }

  const to = c.tables.find(t => t.id === a.to_table_id)
  if (!to) return no(`Meja ${a.to_table_name ?? ''} tidak ada di tablet kasir. Minta kasir memuat ulang.`)
  if (to.id === table.id) return no('Pilih meja lain.')
  const into = billOfTable(c.orders, c.seats, to.id)

  if (a.kind === 'move') {
    if (bill.table_id !== table.id) return no(`Meja ${table.name} sudah digabung ke Meja ${bill.table_name}. Pindahkan dari Meja ${bill.table_name}.`)
    if (into) return no(`Meja ${to.name} sudah punya tagihan. Pakai Gabung Meja.`)
    const state = c.stateOf(to)
    if (state !== 'free' && state !== 'cleaning') return no(`Meja ${to.name} masih terisi. Pilih meja lain.`)
    return { ok: true, kind: 'move', order: bill, to }
  }

  if (!into) return no(`Meja ${to.name} belum punya tagihan terbuka. Pakai Pindah Meja.`)
  if (into.id === bill.id) return no(`Meja ${table.name} dan ${to.name} sudah satu tagihan.`)
  if (paying(into)) return no(`Meja ${into.table_name} sedang dibayar di kasir.`)
  const onScreen = [bill, into].find(o => c.activeIds.includes(o.id))
  if (onScreen) return no(`Meja ${onScreen.table_name} sedang dibuka di kasir. Coba lagi setelah kasir menutupnya.`)
  return { ok: true, kind: 'merge', from: bill, into }
}

/** Pemberitahuan di tablet kasir setelah permintaan diterapkan. */
export function actionNotice(a: Pick<TableAction, 'kind' | 'table_name' | 'to_table_name' | 'pax' | 'waiter_name'>): string {
  const who = a.waiter_name || 'Pelayan'
  switch (a.kind) {
    case 'seat':
      return `${who} mendudukkan ${a.pax ?? 1} tamu di Meja ${a.table_name}.`
    case 'pax':
      return `${who} mengubah jumlah tamu Meja ${a.table_name} menjadi ${a.pax ?? 1}.`
    case 'move':
      return `${who} memindahkan Meja ${a.table_name} ke Meja ${a.to_table_name}.`
    case 'merge':
      return `${who} menggabungkan tagihan Meja ${a.table_name} ke Meja ${a.to_table_name}.`
  }
}

/** Ringkasan permintaan di HP pelayan. */
export function actionTitle(a: Pick<TableAction, 'kind' | 'table_name' | 'to_table_name' | 'pax'>): string {
  switch (a.kind) {
    case 'seat':
      return `Dudukkan ${a.pax ?? 1} tamu di Meja ${a.table_name}`
    case 'pax':
      return `Jumlah tamu Meja ${a.table_name} jadi ${a.pax ?? 1}`
    case 'move':
      return `Pindah Meja ${a.table_name} ke Meja ${a.to_table_name}`
    case 'merge':
      return `Gabung Meja ${a.table_name} ke Meja ${a.to_table_name}`
  }
}

export const actionStatusName: Record<TableActionStatus, string> = {
  waiting: 'Menunggu Kasir',
  applied: 'Diterapkan Kasir',
  rejected: 'Ditolak Kasir',
}

/**
 * Papan meja di HP pelayan: meja yang terbuka di tablet kasir tetapi belum tercatat di server
 * (belum dikirim ke dapur) ditampilkan sebagai Belum Bayar, dan meja gabungan menyebut meja utamanya.
 */
export function boardSeats(
  seats: ReadonlyMap<string, Seating>,
  cashier: readonly CashierTable[],
  tables: readonly DiningTable[],
): Map<string, Seating> {
  const out = new Map(seats)
  const name = (id: string | null) => tables.find(t => t.id === id)?.name ?? null
  for (const c of cashier) {
    const seat = out.get(c.table_id)
    if (seat && seat.status === 'occupied') {
      if (c.merged_into_table_id && !seat.linked_table_name) out.set(c.table_id, { ...seat, linked_table_name: name(c.merged_into_table_id) })
      continue
    }
    out.set(c.table_id, {
      seating_id: `kasir:${c.table_order_id}`,
      table_id: c.table_id,
      table_name: name(c.table_id) ?? '',
      status: 'occupied',
      seated_at: c.opened_at ?? new Date().toISOString(),
      left_at: null,
      open_table_order_id: c.table_order_id,
      linked_table_name: c.merged_into_table_id ? name(c.merged_into_table_id) : null,
      orders: [],
    })
  }
  return out
}

/** Pax per meja di HP pelayan; meja gabungan memakai pax meja utamanya. */
export function paxByTable(cashier: readonly CashierTable[]): Map<string, number> {
  const byTable = new Map(cashier.map(c => [c.table_id, c]))
  const out = new Map<string, number>()
  for (const c of cashier) {
    const main = c.merged_into_table_id ? byTable.get(c.merged_into_table_id) : c
    if (main?.pax) out.set(c.table_id, main.pax)
  }
  return out
}

/** Tagihan sementara dari server (waiter_bill). */
export interface WaiterBill {
  table_order_id: string | null
  table_name?: string
  opened_at?: string
  charges?: TableCharges
  tables?: string[]
  lines: SentLine[]
}

/** Total tagihan sementara: item terkirim, pajak, service, dan pembulatan; tanpa diskon. */
export function billTotals(bill: WaiterBill) {
  if (!bill.table_order_id || !bill.charges || bill.lines.length === 0) return null
  const cart = sentCart(bill.lines)
  const totals = cartTotals(cart, new Map(), chargeRowOf(bill.charges), true, null)
  return totals ? { cart, totals } : null
}
