/**
 * Pesanan meja di tablet kasir (Tahap 6a). Meja dibuka di tablet; item yang belum dikirim
 * hanya ada di tablet. Kirim ke Dapur menjadi entri antrean (send_to_kitchen) dan tiket dapur;
 * isi dan harga yang terkirim diambil dari entri itu. Bayar lewat record_sale dengan
 * table_order_id, dan server mencocokkan tagihan dengan semua tiket dapur meja itu.
 * Fungsi di sini murni; penyimpanannya di offline-db.ts.
 */
import type { ChargeRow, TaxType } from './charges'
import type { Entry } from './outbox'
import { newDocument, type PrintDocument } from './printing/escpos'
import { modifiersOf, type CartLine, type SellItem } from './sale'
import { stationGroups, ticketTitle } from './stations'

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
  /** Jenis pajak saat meja dibuka. Meja lama atau tablet lama: tidak ada, server memakai pengaturan outlet. */
  tax_type?: TaxType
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
  /** Stall tempat item ini dicetak (Tahap K1). Tiket lama: tidak ada. */
  station_id?: string | null
  station_name?: string | null
}

export interface LocalTableOrder {
  id: string
  table_id: string
  table_name: string
  opened_at: string
  charges: TableCharges
  /** Item yang belum dikirim ke dapur. */
  drafts: CartLine[]
  /** merged: tagihannya digabung ke meja lain (merged_into) dan dibayar dari sana. */
  status: 'open' | 'paid' | 'merged'
  closed_at?: string
  merged_into?: string
  /** Gabungnya sudah dikirim (atau masuk antrean) ke server. */
  linked?: boolean
  /** Jumlah tamu; dicatat di server saat dibayar. Salinan lama: tidak ada, dianggap 1. */
  pax?: number
}

/** Pindah atau gabung meja di antrean. */
export interface TableChangeMeta {
  action: 'move' | 'merge'
  from_name: string
  to_name: string
}

export interface KitchenMeta {
  table_order_id: string
  table_name: string
  lines: SentLine[]
  sent_at: string
  /** Nama kasir yang menekan Kirim ke Dapur (tiket lama di tablet belum punya). */
  sent_by_name?: string
  /** Semua tiket stall kiriman ini sudah tercetak. */
  printed: boolean
  /** Stall yang tiketnya sudah tercetak (kunci dari stationGroups), bila belum semua. */
  printed_stations?: string[]
  /** Jumlah tamu meja saat dikirim; dicetak di tiket. */
  pax?: number
  /** Kiriman dari pesanan HP pelayan yang diterima kasir; status Tiket Dicetak dikirim ke HP pelayan. */
  waiter_order_id?: string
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
    ...(charges.tax_type ? { tax_type: charges.tax_type } : {}),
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
    ...(t.tax_type ? { tax_type: t.tax_type } : {}),
  }
}

type Ids = string | readonly string[]
const ofIds = (entry: Entry, ids: Ids) => {
  const id = (entry.meta as KitchenMeta | undefined)?.table_order_id
  return entry.kind === 'kitchen' && id !== undefined && (typeof ids === 'string' ? id === ids : ids.includes(id))
}

/** Kiriman ke dapur untuk satu tagihan meja (beserta meja yang digabung), urut waktu. Yang ditolak server tidak dihitung. */
export const kitchenEntries = (entries: readonly Entry[], ids: Ids) => entries.filter(e => ofIds(e, ids) && e.status !== 'failed')

/** Kiriman ke dapur yang ditolak server: perlu tindakan sebelum meja bisa dibayar. */
export const rejectedKitchen = (entries: readonly Entry[], ids: Ids) => entries.filter(e => ofIds(e, ids) && e.status === 'failed')

/** Tagihan meja dan semua meja yang digabung ke sana. */
export function billIds(orders: readonly LocalTableOrder[], id: string): string[] {
  const out = [id]
  for (let i = 0; i < out.length; i++) {
    for (const o of orders) if (o.status === 'merged' && o.merged_into === out[i] && !out.includes(o.id)) out.push(o.id)
  }
  return out
}

/** Tagihan meja sudah tercatat di server (atau akan tercatat: kiriman ke dapur di antrean). */
export const onServer = (entries: readonly Entry[], id: string) => kitchenEntries(entries, id).length > 0

/** Pindah meja: perintah untuk server bila tagihannya sudah tercatat di sana. */
export function planMove(order: LocalTableOrder, entries: readonly Entry[], table: DiningTable) {
  const moved: LocalTableOrder = { ...order, table_id: table.id, table_name: table.name }
  const request = onServer(entries, order.id) ? { action: 'move', table_order_id: order.id, table_id: table.id } : null
  const meta: TableChangeMeta = { action: 'move', from_name: order.table_name, to_name: table.name }
  return { moved, request, meta }
}

/**
 * Gabung tagihan meja `from` ke meja `into`; item yang belum dikirim ikut pindah. Server perlu
 * tagihan tujuan: bila hanya tagihan asal yang sudah di server, arahnya dibalik. Bila keduanya
 * belum di server, gabungnya dikirim saat tagihan tujuan pertama kali dikirim ke dapur.
 */
export function planMerge(orders: readonly LocalTableOrder[], entries: readonly Entry[], fromId: string, intoId: string, now: Date) {
  let from = orders.find(o => o.id === fromId && o.status === 'open')
  let into = orders.find(o => o.id === intoId && o.status === 'open')
  if (!from || !into || from.id === into.id) return null
  const swapped = !onServer(entries, into.id) && onServer(entries, from.id)
  if (swapped) [from, into] = [into, from]
  const linked = onServer(entries, into.id)
  const fromIdFinal = from.id
  const intoFinal = into
  const next = orders.map(o => {
    if (o.id === fromIdFinal)
      return { ...o, status: 'merged' as const, merged_into: intoFinal.id, drafts: [], closed_at: now.toISOString(), linked }
    // Gabung meja: jumlah tamu dijumlahkan.
    if (o.id === intoFinal.id) return { ...o, drafts: [...o.drafts, ...from!.drafts], pax: Math.min(999, (o.pax ?? 1) + (from!.pax ?? 1)) }
    // Meja yang dulu digabung ke meja asal ikut ke meja tujuan.
    if (o.status === 'merged' && o.merged_into === fromIdFinal) return { ...o, merged_into: intoFinal.id }
    return o
  })
  const meta: TableChangeMeta = { action: 'merge', from_name: from.table_name, to_name: into.table_name }
  return { orders: next, request: linked ? mergeRequest(from, into.id) : null, meta, from, into, swapped }
}

const mergeRequest = (from: Pick<LocalTableOrder, 'id' | 'table_id'>, intoId: string) => ({
  action: 'merge',
  from_id: from.id,
  from_table_id: from.table_id,
  into_id: intoId,
})

/** Gabung yang belum dikirim ke server, untuk dikirim setelah tagihan tujuan tercatat. */
export function pendingMerges(orders: readonly LocalTableOrder[], intoId: string, intoName: string) {
  return orders
    .filter(o => o.status === 'merged' && o.merged_into === intoId && !o.linked)
    .map(o => ({ id: o.id, request: mergeRequest(o, intoId), meta: { action: 'merge', from_name: o.table_name, to_name: intoName } as TableChangeMeta }))
}

/** Isi satu tiket: jawaban server bila sudah terkirim (harga server), selain itu salinan tablet. */
export function ticketLines(entry: Entry): SentLine[] {
  const fromServer = entry.status === 'sent' ? (entry.result?.items as SentLine[] | undefined) : undefined
  return fromServer ?? (entry.meta as KitchenMeta).lines
}

/** Nomor tiket dari server; kosong selama belum terkirim. */
export const ticketNumber = (entry: Entry) => (typeof entry.result?.number === 'number' ? entry.result.number : null)

export const sentLines = (entries: readonly Entry[], ids: Ids) => kitchenEntries(entries, ids).flatMap(ticketLines)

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
      ...(item.station ? { station_id: item.station.id, station_name: item.station.name } : {}),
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

/** Nama meja yang punya pesanan belum dibayar, urut; meja yang dibuka tanpa item tidak dihitung. */
export function unpaidTables(orders: readonly LocalTableOrder[], entries: readonly Entry[]): string[] {
  return [...openOrders(orders).values()]
    .filter(o => o.drafts.length > 0 || sentLines(entries, billIds(orders, o.id)).length > 0)
    .map(o => o.table_name)
    .sort((a, b) => a.localeCompare(b, 'id', { numeric: true }))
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

/** Tiket stall ini sudah tercetak. */
export const stationPrinted = (meta: Pick<KitchenMeta, 'printed' | 'printed_stations'>, key: string) =>
  meta.printed || (meta.printed_stations ?? []).includes(key)

/** Tandai satu stall tercetak; printed menjadi true bila semua stall kiriman ini sudah. */
export function markStationPrinted(meta: KitchenMeta, keys: readonly string[], key: string): KitchenMeta {
  const done = [...new Set([...(meta.printed_stations ?? []), key])].filter(k => keys.includes(k))
  return keys.every(k => done.includes(k)) ? { ...meta, printed: true, printed_stations: undefined } : { ...meta, printed_stations: done }
}

/** Tiket CO 58 mm untuk satu stall: nama stall, meja besar, nomor kiriman, item tanpa harga. */
export function kitchenTicket(
  meta: Pick<KitchenMeta, 'table_name' | 'lines' | 'sent_at' | 'sent_by_name' | 'waiter_order_id' | 'pax'>,
  number: number | null,
  timeZone: string,
  station: string | null = null,
): PrintDocument {
  const time = new Intl.DateTimeFormat('id-ID', { timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(
    new Date(meta.sent_at),
  )
  const d = newDocument()
  d.ops.push(
    { t: 'text', text: ticketTitle(station), bold: true, align: 'center' },
    { t: 'text', text: `MEJA ${meta.table_name}`, bold: true, align: 'center', large: true },
    { t: 'text', text: `${number ? `Kiriman ${number}` : 'Kiriman baru'} - ${time.replaceAll('.', ':')}`, align: 'center' },
  )
  if (meta.pax) d.ops.push({ t: 'text', text: `${meta.pax} tamu`, align: 'center' })
  if (meta.sent_by_name) d.ops.push({ t: 'text', text: `${meta.waiter_order_id ? 'Pelayan' : 'Kasir'}: ${meta.sent_by_name}`, align: 'center' })
  d.ops.push({ t: 'rule' })
  for (const l of meta.lines) {
    d.ops.push({ t: 'text', text: `${l.qty}x ${l.name}`, bold: true })
    if (l.modifiers.length) d.ops.push({ t: 'text', text: `   - ${l.modifiers.map(m => m.name).join(', ')}` })
    if (l.note) d.ops.push({ t: 'text', text: `   * ${l.note}` })
  }
  d.ops.push({ t: 'rule' }, { t: 'feed', lines: 2 })
  return d
}

/** Tiket CO satu kiriman, satu per stall; key: hanya stall itu (cetak satu stall). */
export function kitchenTickets(entry: Entry, timeZone: string, key?: string): { key: string; name: string | null; doc: PrintDocument }[] {
  const meta = entry.meta as KitchenMeta
  return stationGroups(ticketLines(entry))
    .filter(g => key === undefined || g.key === key)
    .map(g => ({ key: g.key, name: g.name, doc: kitchenTicket({ ...meta, lines: g.lines }, ticketNumber(entry), timeZone, g.name) }))
}
