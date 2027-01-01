/**
 * Pesanan meja dari HP pelayan (Tahap P1). HP pelayan mengirim ke server (submit_waiter_order);
 * tablet kasir yang membuka shift mengambilnya (waiter_inbox), lalu kasir menekan Terima dan
 * Cetak: isi pesanan dikirim ke dapur lewat send_to_kitchen biasa. Lihat migrasi
 * 20261215180100_waiter_orders dan docs/keputusan-alur.md.
 */
import { addLine, type CartLine, type SellItem } from './sale'
import { basePriceOn, outletPriceOn, type PriceChange } from './prices'

export type WaiterOrderStatus = 'waiting' | 'accepted' | 'rejected'

/** Satu baris pesanan pelayan, dengan nama dan harga dari server saat dikirim. */
export interface WaiterOrderItem {
  menu_item_id: string
  name: string
  qty: number
  unit_price: number
  modifiers: { id: string; group_name: string; name: string; extra_price: number }[]
  note: string | null
}

/** Pesanan pelayan dari server (waiter_inbox, submit_waiter_order, atau tabel waiter_orders). */
export interface WaiterOrder {
  id: string
  table_id: string
  table_name: string
  /** Jumlah tamu bila meja dibuka dari pesanan ini. */
  pax: number | null
  items: WaiterOrderItem[]
  created_at: string
  status: WaiterOrderStatus
  decided_at: string | null
  reject_reason: string | null
  printed_at: string | null
  waiter_name?: string
}

/** Pesanan yang masih di HP pelayan: draf, atau sedang dikirim. */
export interface WaiterDraft {
  id: string
  table_id: string
  table_name: string
  pax: number | null
  lines: CartLine[]
  updated_at: string
}

/** Isi permintaan submit_waiter_order. */
export function waiterRequest(draft: WaiterDraft, outletId: string) {
  return {
    id: draft.id,
    outlet_id: outletId,
    table_id: draft.table_id,
    pax: draft.pax,
    items: draft.lines.map(l => ({ menu_item_id: l.itemId, qty: l.qty, modifiers: l.modifierIds, note: l.note || null })),
  }
}

/**
 * Dipakai saat server menjawab pesanan ini sudah pernah diterima (kiriman ulang): bandingkan draf
 * dengan yang tercatat. `extra` = item draf yang belum tercatat; `fewer` = yang tercatat lebih
 * banyak daripada draf (item sudah dikurangi di HP sesudah terkirim).
 */
export function unsentLines(lines: readonly CartLine[], items: readonly WaiterOrderItem[]) {
  const keyOf = (id: string, modifiers: readonly string[], note: string) => JSON.stringify([id, [...modifiers].sort(), note.trim()])
  const recorded = new Map<string, number>()
  for (const i of items) {
    const key = keyOf(i.menu_item_id, i.modifiers.map(m => m.id), i.note ?? '')
    recorded.set(key, (recorded.get(key) ?? 0) + i.qty)
  }
  const extra: CartLine[] = []
  for (const l of lines) {
    const key = keyOf(l.itemId, l.modifierIds, l.note)
    const used = Math.min(l.qty, recorded.get(key) ?? 0)
    recorded.set(key, (recorded.get(key) ?? 0) - used)
    if (l.qty > used) extra.push({ ...l, qty: l.qty - used })
  }
  return { extra, fewer: [...recorded.values()].some(qty => qty > 0) }
}

/** Baris keranjang dari isi pesanan pelayan, untuk dikirim ke dapur dari tablet kasir. */
export function waiterLines(items: readonly WaiterOrderItem[]): CartLine[] {
  let cart: CartLine[] = []
  for (const i of items) {
    cart = addLine(cart, { itemId: i.menu_item_id, modifierIds: i.modifiers.map(m => m.id), qty: i.qty, note: i.note ?? '' })
  }
  return cart
}

/**
 * Masalah isi pesanan pelayan menurut menu di tablet kasir; kosong bila bisa dikirim.
 * Menu atau pilihan yang tidak dikenal tablet (dihapus, atau salinan menu tablet belum
 * diperbarui) harus dibereskan dulu: muat ulang menu, atau tolak pesanan.
 */
export function waiterProblem(items: readonly WaiterOrderItem[], menu: ReadonlyMap<string, SellItem>): string {
  for (const i of items) {
    const item = menu.get(i.menu_item_id)
    if (!item) return `${i.name} tidak dijual di tablet ini. Muat ulang menu, atau tolak pesanan.`
    const known = new Set(item.groups.flatMap(g => g.modifiers.map(m => m.id)))
    const gone = i.modifiers.find(m => !known.has(m.id))
    if (gone) return `Pilihan ${gone.name} untuk ${i.name} tidak dikenal tablet ini. Muat ulang menu, atau tolak pesanan.`
  }
  return ''
}

/** Total harga menu pesanan pelayan (belum pajak dan service). */
export const waiterSubtotal = (items: readonly Pick<WaiterOrderItem, 'qty' | 'unit_price' | 'modifiers'>[]) =>
  items.reduce((sum, i) => sum + i.qty * (i.unit_price + i.modifiers.reduce((s, m) => s + m.extra_price, 0)), 0)

/** Status di HP pelayan. */
export type WaiterStage = 'draft' | 'sending' | 'waiting' | 'accepted' | 'printed' | 'rejected'

export const waiterStageName: Record<WaiterStage, string> = {
  draft: 'Draf',
  sending: 'Mengirim',
  waiting: 'Menunggu Kasir',
  accepted: 'Diterima Kasir',
  printed: 'Tiket Dicetak',
  rejected: 'Ditolak Kasir',
}

export function waiterStage(order: Pick<WaiterOrder, 'status' | 'printed_at'>): WaiterStage {
  if (order.status === 'rejected') return 'rejected'
  if (order.status === 'waiting') return 'waiting'
  return order.printed_at ? 'printed' : 'accepted'
}

/** Pesanan yang baru masuk (ID yang belum pernah terlihat); untuk bunyi di tablet kasir. */
export const newArrivals = (seen: ReadonlySet<string>, list: readonly Pick<WaiterOrder, 'id'>[]) => list.filter(o => !seen.has(o.id))

/** Data menu mentah dari tabel; aturannya sama dengan menu tablet kasir. */
export interface RawMenu {
  categories: { id: string; name: string }[]
  items: { id: string; category_id: string; name: string; price: number }[]
  outletItems: { menu_item_id: string; price: number | null; available: boolean }[]
  groups: { id: string; name: string; min_select: number; max_select: number }[]
  modifiers: { id: string; group_id: string; name: string; extra_price: number }[]
  links: { menu_item_id: string; group_id: string }[]
  /** Tahap H1: jadwal harga, outlet, dan tanggal hari bisnis. Tanpa ini harga awal yang dipakai. */
  pricing?: { changes: PriceChange[]; outletId: string; date: string }
}

/** Menu yang bisa dipesan di outlet: kategori aktif, menu aktif, tidak dimatikan di outlet. */
export function waiterMenu(raw: RawMenu): { categories: { id: string; name: string }[]; items: SellItem[] } {
  const activeCategory = new Set(raw.categories.map(c => c.id))
  const outletRow = new Map(raw.outletItems.map(m => [m.menu_item_id, m]))
  const groups = new Map(
    raw.groups.map(g => [
      g.id,
      { ...g, modifiers: raw.modifiers.filter(m => m.group_id === g.id).map(({ id, name, extra_price }) => ({ id, name, extra_price })) },
    ]),
  )
  const items: SellItem[] = []
  for (const m of raw.items) {
    const row = outletRow.get(m.id)
    if (!activeCategory.has(m.category_id) || row?.available === false) continue
    items.push({
      id: m.id,
      category_id: m.category_id,
      name: m.name,
      price: raw.pricing
        ? (outletPriceOn(raw.pricing.changes, m.id, raw.pricing.outletId, raw.pricing.date, row?.price ?? null) ??
          basePriceOn(raw.pricing.changes, m.id, raw.pricing.date, m.price))
        : (row?.price ?? m.price),
      groups: raw.links.filter(l => l.menu_item_id === m.id).flatMap(l => groups.get(l.group_id) ?? []),
    })
  }
  return { categories: raw.categories.filter(c => items.some(i => i.category_id === c.id)), items }
}
