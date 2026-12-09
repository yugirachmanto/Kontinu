/**
 * Pesanan meja di tablet kasir (Tahap 6a). Meja dibuka di tablet; item yang belum dikirim
 * hanya ada di tablet. Kirim ke Dapur menjadi entri antrean (send_to_kitchen) dan tiket dapur;
 * isi dan harga yang terkirim diambil dari entri itu. Bayar lewat record_sale dengan
 * table_order_id, dan server mencocokkan tagihan dengan semua tiket dapur meja itu.
 * Fungsi di sini murni; penyimpanannya di offline-db.ts.
 */
import type { ChargeRow } from './charges'
import type { Entry } from './outbox'
import { newDocument, type PrintDocument } from './printing/escpos'
import { modifiersOf, type CartLine, type SellItem } from './sale'

export interface DiningTable {
  id: string
  name: string
  area_id: string
}

export interface TableArea {
  id: string
  name: string
}

/** Pajak, service, pembulatan, dan batas diskon yang dikunci saat meja dibuka. Cermin table_orders.charges. */
export interface TableCharges {
  tax_bps: number
  tax_included: boolean
  service_bps: number
  service_included: boolean
  service_taxable: boolean
  cash_rounding_step: number
  discount_free_bps: number
}

export interface SentModifier {
  id: string
  group_name: string
  name: string
  extra_price: number
}

/** Satu baris tiket dapur. Cermin kitchen_tickets.items. */
export interface SentLine {
  menu_item_id: string
  name: string
  qty: number
  unit_price: number
  modifiers: SentModifier[]
  note: string | null
}

export interface LocalTableOrder {
  id: string
  table_id: string
  table_name: string
  opened_at: string
  charges: TableCharges
  /** Item yang belum dikirim ke dapur. */
  drafts: CartLine[]
  status: 'open' | 'paid'
  closed_at?: string
}

export interface KitchenMeta {
  table_order_id: string
  table_name: string
  lines: SentLine[]
  sent_at: string
  /** Tiket sudah tercetak di printer dapur. */
  printed: boolean
}

export function tableCharges(charges: ChargeRow, serviceCharge: boolean, discountFreeBps: number): TableCharges {
  const service = charges.service_enabled && serviceCharge
  return {
    tax_bps: charges.tax_enabled ? charges.tax_bps : 0,
    tax_included: charges.tax_enabled && charges.tax_included,
    service_bps: service ? charges.service_bps : 0,
    service_included: service && charges.service_included,
    service_taxable: charges.service_taxable,
    cash_rounding_step: charges.cash_rounding_step,
    discount_free_bps: discountFreeBps,
  }
}

/** Kebalikan tableCharges, untuk modul hitung keranjang (dengan service). */
export function chargeRowOf(t: TableCharges): ChargeRow {
  return {
    tax_enabled: true,
    tax_bps: t.tax_bps,
    tax_included: t.tax_included,
    service_enabled: true,
    service_bps: t.service_bps,
    service_included: t.service_included,
    service_taxable: t.service_taxable,
    cash_rounding_step: t.cash_rounding_step,
  }
}

/** Kiriman ke dapur untuk satu meja, urut waktu. Yang ditolak server tidak dihitung. */
export const kitchenEntries = (entries: readonly Entry[], tableOrderId: string) =>
  entries.filter(e => e.kind === 'kitchen' && (e.meta as KitchenMeta | undefined)?.table_order_id === tableOrderId && e.status !== 'failed')

/** Kiriman ke dapur yang ditolak server: perlu tindakan sebelum meja bisa dibayar. */
export const rejectedKitchen = (entries: readonly Entry[], tableOrderId: string) =>
  entries.filter(e => e.kind === 'kitchen' && (e.meta as KitchenMeta | undefined)?.table_order_id === tableOrderId && e.status === 'failed')

/** Isi satu tiket: jawaban server bila sudah terkirim (harga server), selain itu salinan tablet. */
export function ticketLines(entry: Entry): SentLine[] {
  const fromServer = entry.status === 'sent' ? (entry.result?.items as SentLine[] | undefined) : undefined
  return fromServer ?? (entry.meta as KitchenMeta).lines
}

/** Nomor tiket dari server; kosong selama belum terkirim. */
export const ticketNumber = (entry: Entry) => (typeof entry.result?.number === 'number' ? entry.result.number : null)

export const sentLines = (entries: readonly Entry[], tableOrderId: string) => kitchenEntries(entries, tableOrderId).flatMap(ticketLines)

const sentKey = (l: SentLine) =>
  [l.menu_item_id, l.unit_price, [...l.modifiers].map(m => `${m.id}:${m.extra_price}`).sort().join(','), (l.note ?? '').trim()].join('|')

/** Item yang sudah dikirim sebagai baris keranjang terkunci; baris yang sama persis digabung. */
export function sentCart(lines: readonly SentLine[]): CartLine[] {
  const out = new Map<string, CartLine>()
  for (const l of lines) {
    const key = `sent:${sentKey(l)}`
    const existing = out.get(key)
    if (existing) {
      existing.qty += l.qty
      continue
    }
    out.set(key, {
      key,
      itemId: l.menu_item_id,
      modifierIds: l.modifiers.map(m => m.id),
      qty: l.qty,
      note: l.note ?? '',
      locked: {
        name: l.name,
        unit_price: l.unit_price,
        modifiers: l.modifiers.map(m => ({ id: m.id, name: m.name, extra_price: m.extra_price, group: m.group_name })),
      },
    })
  }
  return [...out.values()]
}

/** Isi kiriman ke dapur dari item yang belum dikirim: payload untuk server dan salinan untuk tablet. */
export function kitchenItems(drafts: readonly CartLine[], items: ReadonlyMap<string, SellItem>) {
  const payload: Record<string, unknown>[] = []
  const lines: SentLine[] = []
  for (const d of drafts) {
    const item = items.get(d.itemId)
    if (!item) continue
    const mods = modifiersOf(item, d.modifierIds)
    payload.push({
      menu_item_id: d.itemId,
      qty: d.qty,
      modifiers: d.modifierIds,
      modifier_prices: Object.fromEntries(mods.map(m => [m.id, m.extra_price])),
      unit_price: item.price,
      note: d.note || null,
    })
    lines.push({
      menu_item_id: d.itemId,
      name: item.name,
      qty: d.qty,
      unit_price: item.price,
      modifiers: mods.map(m => ({ id: m.id, group_name: m.group, name: m.name, extra_price: m.extra_price })),
      note: d.note || null,
    })
  }
  return { payload, lines }
}

/** Draf yang menunya sudah tidak dijual lagi; harus dihapus sebelum dikirim. */
export const unsellableDrafts = (drafts: readonly CartLine[], items: ReadonlyMap<string, SellItem>) => drafts.filter(d => !items.has(d.itemId))

/** Meja yang sedang terbuka di tablet, per meja. */
export function openOrders(orders: readonly LocalTableOrder[]): Map<string, LocalTableOrder> {
  return new Map(orders.filter(o => o.status === 'open').map(o => [o.table_id, o]))
}

/**
 * Meja lunas boleh dibuang dari tablet setelah lewat batas; meja terbuka tidak pernah dibuang.
 */
export const keptOrders = (orders: readonly LocalTableOrder[], now: Date, keepDays = 2) =>
  orders.filter(o => o.status === 'open' || new Date(o.closed_at ?? o.opened_at).getTime() >= now.getTime() - keepDays * 86_400_000)

/** "45 mnt", "1 j 20 mnt". */
export function elapsed(from: string, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - new Date(from).getTime()) / 60_000))
  if (minutes < 60) return `${minutes} mnt`
  const hours = Math.floor(minutes / 60)
  return minutes % 60 ? `${hours} j ${minutes % 60} mnt` : `${hours} j`
}

/** Tiket dapur 58 mm: meja besar, nomor kiriman, item tanpa harga. */
export function kitchenTicket(meta: Pick<KitchenMeta, 'table_name' | 'lines' | 'sent_at'>, number: number | null, timeZone: string): PrintDocument {
  const time = new Intl.DateTimeFormat('id-ID', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(meta.sent_at))
  const d = newDocument()
  d.ops.push(
    { t: 'text', text: 'TIKET DAPUR', bold: true, align: 'center' },
    { t: 'text', text: `MEJA ${meta.table_name}`, bold: true, align: 'center', large: true },
    { t: 'text', text: `${number ? `Kiriman ${number}` : 'Kiriman baru'} - ${time.replace('.', ':')}`, align: 'center' },
    { t: 'rule' },
  )
  for (const l of meta.lines) {
    d.ops.push({ t: 'text', text: `${l.qty}x ${l.name}`, bold: true })
    if (l.modifiers.length) d.ops.push({ t: 'text', text: `   - ${l.modifiers.map(m => m.name).join(', ')}` })
    if (l.note) d.ops.push({ t: 'text', text: `   * ${l.note}` })
  }
  d.ops.push({ t: 'rule' }, { t: 'feed', lines: 2 })
  return d
}

