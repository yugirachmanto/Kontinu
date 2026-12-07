/**
 * Keranjang dan pembayaran di layar kasir. Server menghitung ulang semuanya (record_sale);
 * fungsi ini memakai modul hitung yang sama supaya angka di layar cocok.
 */
import { calculateTotals, type Totals } from '../domain/bill'
import { channelPrice, type ChannelPricing } from './channels'
import { toChargeSettings, type ChargeRow } from './charges'

export type OrderType = 'dine_in' | 'takeaway' | 'online'

export const orderTypeName: Record<OrderType, string> = {
  dine_in: 'Makan di Tempat',
  takeaway: 'Bawa Pulang',
  online: 'Online',
}

export interface ModifierOption {
  id: string
  name: string
  extra_price: number
}

export interface ModifierGroup {
  id: string
  name: string
  min_select: number
  max_select: number
  modifiers: ModifierOption[]
}

export interface SellItem {
  id: string
  category_id: string
  name: string
  /** Harga di outlet ini: harga outlet, atau harga dasar bila outlet tidak mengisi. */
  price: number
  groups: ModifierGroup[]
}

export interface SaleChannel extends ChannelPricing {
  id: string
  name: string
  /** Harga khusus per menu di kanal ini. */
  special: Record<string, number>
}

export interface CartLine {
  key: string
  itemId: string
  modifierIds: string[]
  qty: number
  note: string
}

/** Harga satu porsi tanpa pilihan tambahan, menurut jenis pesanan. Cermin record_sale. */
export function unitPrice(item: SellItem, channel: SaleChannel | null): number {
  if (!channel) return item.price
  return channelPrice(item.price, null, channel, channel.special[item.id] ?? null)
}

export function modifiersOf(item: SellItem, ids: readonly string[]): (ModifierOption & { group: string })[] {
  return item.groups.flatMap(g => g.modifiers.filter(m => ids.includes(m.id)).map(m => ({ ...m, group: g.name })))
}

export function linePrice(item: SellItem, line: Pick<CartLine, 'modifierIds'>, channel: SaleChannel | null): number {
  return unitPrice(item, channel) + modifiersOf(item, line.modifierIds).reduce((sum, m) => sum + m.extra_price, 0)
}

/** Pesan bila pilihan belum sesuai aturan grup; kosong bila sudah benar. */
export function modifierProblem(groups: readonly ModifierGroup[], selected: readonly string[]): string {
  for (const g of groups) {
    const count = g.modifiers.filter(m => selected.includes(m.id)).length
    if (count < g.min_select) return g.min_select === 1 ? `Pilih ${g.name}.` : `Pilih minimal ${g.min_select} ${g.name}.`
    if (count > g.max_select) return `${g.name} paling banyak ${g.max_select}.`
  }
  return ''
}

/** Baris yang sama persis (menu, pilihan, catatan) digabung jumlahnya. */
export const lineKey = (itemId: string, modifierIds: readonly string[], note: string) =>
  [itemId, [...modifierIds].sort().join(','), note.trim()].join('|')

export function addLine(cart: readonly CartLine[], line: Omit<CartLine, 'key'>): CartLine[] {
  const key = lineKey(line.itemId, line.modifierIds, line.note)
  const existing = cart.find(l => l.key === key)
  if (existing) return cart.map(l => (l.key === key ? { ...l, qty: Math.min(999, l.qty + line.qty) } : l))
  return [...cart, { ...line, key, note: line.note.trim() }]
}

export function cartTotals(
  cart: readonly CartLine[],
  items: ReadonlyMap<string, SellItem>,
  charges: ChargeRow,
  withService: boolean,
  channel: SaleChannel | null,
): Totals | null {
  const lines = cart.flatMap(l => {
    const item = items.get(l.itemId)
    return item ? [{ id: l.key, qty: l.qty, unitPrice: linePrice(item, l, channel) }] : []
  })
  if (!lines.length) return null
  return calculateTotals(lines, toChargeSettings(charges, withService))
}

export interface Settlement {
  /** Sisa setelah non-tunai; harus dibayar tunai. */
  remainder: number
  /** Tunai yang harus diterima: sisa dibulatkan ke bawah. */
  cashDue: number
  /** Pembulatan tunai, nol atau negatif. */
  rounding: number
  /** Kembalian; nol bila belum cukup. */
  change: number
  /** Kekurangan tunai; nol bila sudah cukup. */
  short: number
  /** Non-tunai melebihi total. */
  overpaid: boolean
}

/** Bayar campur: non-tunai dibayar persis, sisanya tunai dibulatkan ke bawah. Cermin record_sale. */
export function settle(total: number, nonCash: number, cashStep: number, tendered: number): Settlement {
  const remainder = Math.max(0, total - nonCash)
  const cashDue = cashStep > 1 ? remainder - (remainder % cashStep) : remainder
  return {
    remainder,
    cashDue,
    rounding: cashDue - remainder,
    change: Math.max(0, tendered - cashDue),
    short: Math.max(0, cashDue - tendered),
    overpaid: nonCash > total,
  }
}

/** Nominal uang tunai yang umum, untuk tombol cepat: uang pas lalu pecahan di atasnya. */
export function quickCash(due: number): number[] {
  const notes = [10000, 20000, 50000, 100000]
  const options = new Set<number>([due])
  for (const n of notes) {
    const rounded = Math.ceil(due / n) * n
    if (rounded > due) options.add(rounded)
  }
  return [...options].filter(v => v > 0).sort((a, b) => a - b).slice(0, 4)
}

/** Nomor struk seperti yang disusun server: KODE-K1-YYMMDD-0001. */
export function billNumber(outletCode: string, deviceNumber: number, businessDate: string, seq: number): string {
  return `${outletCode}-K${deviceNumber}-${businessDate.slice(2).replace(/-/g, '')}-${String(seq).padStart(4, '0')}`
}
