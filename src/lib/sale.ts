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
  /** Stall tempat CO menu ini dicetak di outlet ini. Salinan menu lama di tablet: tidak ada, satu tiket tanpa nama stall. */
  station?: { id: string; name: string }
}

export interface SaleChannel extends ChannelPricing {
  id: string
  name: string
  /** Harga khusus per menu di kanal ini. */
  special: Record<string, number>
}

/** Cara persetujuan diskon atau compliment; diperiksa ulang server. */
export interface Approval {
  by: 'own' | 'limit' | 'pin'
  approver_id?: string
  approver_name?: string
  approved_at?: string
}

export type DiscountMode = 'percent' | 'amount'

export interface DiscountInput {
  mode: DiscountMode
  /** Persen dalam basis poin (10% = 1000), atau rupiah. */
  value: number
  reason: string
  approval: Approval
}

export interface ComplimentInput {
  type_id: string
  type_name: string
  reason: string
  approval: Approval
}

/** Harga yang dikunci saat item meja dikirim ke dapur; tidak ikut berubah bila menu berubah. */
export interface LockedPrice {
  name: string
  unit_price: number
  modifiers: (ModifierOption & { group: string })[]
}

export interface CartLine {
  key: string
  itemId: string
  modifierIds: string[]
  qty: number
  note: string
  discount?: DiscountInput
  compliment?: ComplimentInput
  /** Item meja yang sudah dikirim ke dapur: harga terkunci, jumlah tidak bisa diubah. */
  locked?: LockedPrice
}

export const isAdjusted = (line: Pick<CartLine, 'discount' | 'compliment'>) => Boolean(line.discount || line.compliment)

/** Rupiah diskon; persen dibulatkan ke bawah. Cermin app.discount_amount. */
export function discountAmount(base: number, discount: Pick<DiscountInput, 'mode' | 'value'>): number {
  return discount.mode === 'percent' ? Math.floor((base * discount.value) / 10_000) : discount.value
}

/** Diskon sampai batas persen outlet boleh tanpa persetujuan. Cermin record_sale. */
export const withinLimit = (amount: number, base: number, freeBps: number) => amount * 10_000 <= freeBps * base

/** "10%", "Rp5.000". */
export function discountLabel(discount: Pick<DiscountInput, 'mode' | 'value'>): string {
  return discount.mode === 'percent'
    ? `${(discount.value / 100).toLocaleString('id-ID', { maximumFractionDigits: 2 })}%`
    : `Rp${discount.value.toLocaleString('id-ID')}`
}

/** Menu yang namanya memuat semua kata pencarian, tanpa membedakan huruf besar. */
export function searchItems<T extends { name: string }>(items: readonly T[], query: string): T[] {
  const words = query.toLocaleLowerCase('id').split(/\s+/).filter(Boolean)
  return items.filter(i => {
    const name = i.name.toLocaleLowerCase('id')
    return words.every(w => name.includes(w))
  })
}

/** Harga satu porsi tanpa pilihan tambahan, menurut jenis pesanan. Cermin record_sale. */
export function unitPrice(item: SellItem, channel: SaleChannel | null): number {
  if (!channel) return item.price
  return channelPrice(item.price, null, channel, channel.special[item.id] ?? null)
}

export function modifiersOf(item: SellItem, ids: readonly string[]): (ModifierOption & { group: string })[] {
  return item.groups.flatMap(g => g.modifiers.filter(m => ids.includes(m.id)).map(m => ({ ...m, group: g.name })))
}

/** Pilihan tambahan sebuah baris: yang terkunci, atau dari menu saat ini. */
export function lineModifiers(item: SellItem | undefined, line: Pick<CartLine, 'modifierIds' | 'locked'>): (ModifierOption & { group: string })[] {
  if (line.locked) return line.locked.modifiers
  return item ? modifiersOf(item, line.modifierIds) : []
}

/** Harga satu porsi baris tanpa pilihan tambahan: yang terkunci, atau menurut jenis pesanan. */
export function lineUnitPrice(item: SellItem | undefined, line: Pick<CartLine, 'locked'>, channel: SaleChannel | null): number {
  if (line.locked) return line.locked.unit_price
  return item ? unitPrice(item, channel) : 0
}

export const lineName = (item: SellItem | undefined, line: Pick<CartLine, 'locked'>) => line.locked?.name ?? item?.name ?? 'Menu'

export function linePrice(item: SellItem | undefined, line: Pick<CartLine, 'modifierIds'> & { locked?: LockedPrice }, channel: SaleChannel | null): number {
  return lineUnitPrice(item, line, channel) + lineModifiers(item, line).reduce((sum, m) => sum + m.extra_price, 0)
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

/** Baris yang sudah diberi diskon atau compliment tidak digabung; menu yang sama jadi baris baru. */
export function addLine(cart: readonly CartLine[], line: Omit<CartLine, 'key' | 'discount' | 'compliment'>): CartLine[] {
  const base = lineKey(line.itemId, line.modifierIds, line.note)
  const existing = cart.find(l => l.key.split('#')[0] === base && !isAdjusted(l) && !l.locked)
  if (existing) return cart.map(l => (l === existing ? { ...l, qty: Math.min(999, l.qty + line.qty) } : l))
  let key = base
  for (let n = 2; cart.some(l => l.key === key); n++) key = `${base}#${n}`
  return [...cart, { ...line, key, note: line.note.trim() }]
}

/**
 * Jumlah per menu yang belum dikirim ke dapur (semua pilihan dijumlah), untuk angka di tombol menu
 * kasir. Baris yang sudah dikirim (terkunci) tidak dihitung.
 */
export function unsentQtyByItem(cart: readonly Pick<CartLine, 'itemId' | 'qty' | 'locked'>[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const l of cart) if (!l.locked) out.set(l.itemId, (out.get(l.itemId) ?? 0) + l.qty)
  return out
}

/**
 * Ganti baris (ubah pilihan, jumlah, atau catatan) di tempatnya. Bila hasilnya sama persis dengan
 * baris lain yang belum didiskon, keduanya digabung seperti addLine.
 */
export function replaceLine(cart: readonly CartLine[], key: string, line: Omit<CartLine, 'key' | 'discount' | 'compliment'>): CartLine[] {
  const at = cart.findIndex(l => l.key === key)
  if (at < 0) return addLine(cart, line)
  const rest = cart.filter(l => l.key !== key)
  const merged = addLine(rest, line)
  if (merged.length === rest.length) return merged
  // Baris baru ada di ujung; kembalikan ke posisi baris lama.
  const added = merged[merged.length - 1]!
  return [...rest.slice(0, at), added, ...rest.slice(at)]
}

export interface CartTotals extends Totals {
  /** Nilai baris per kunci baris: harga x jumlah, dan diskonnya. */
  lines: Record<string, { value: number; discount: number }>
  /** Nilai sebelum diskon pesanan (setelah diskon baris, tanpa compliment): dasar diskon pesanan. */
  orderBase: number
  orderDiscount: number
  /** Nilai jual baris compliment (tidak ditagih). */
  complimentValue: number
  /** Diskon tidak sah: melebihi nilai yang didiskon. */
  problem: string
}

/** Total keranjang, cermin record_sale: compliment tidak ditagih, diskon sebelum service dan pajak. */
export function cartTotals(
  cart: readonly CartLine[],
  items: ReadonlyMap<string, SellItem>,
  charges: ChargeRow,
  withService: boolean,
  channel: SaleChannel | null,
  orderDiscount?: Pick<DiscountInput, 'mode' | 'value'> | null,
): CartTotals | null {
  const lines: CartTotals['lines'] = {}
  const billable: { id: string; qty: number; unitPrice: number; discount: number }[] = []
  let complimentValue = 0
  let problem = ''
  for (const l of cart) {
    const item = items.get(l.itemId)
    if (!item && !l.locked) continue
    const price = linePrice(item, l, channel)
    const value = price * l.qty
    if (l.compliment) {
      complimentValue += value
      lines[l.key] = { value, discount: 0 }
      continue
    }
    let discount = l.discount ? discountAmount(value, l.discount) : 0
    if (discount > value) {
      problem = `Diskon ${lineName(item, l)} melebihi harganya.`
      discount = value
    }
    lines[l.key] = { value, discount }
    billable.push({ id: l.key, qty: l.qty, unitPrice: price, discount })
  }
  if (!Object.keys(lines).length) return null
  const orderBase = billable.reduce((sum, l) => sum + l.qty * l.unitPrice - l.discount, 0)
  let order = orderDiscount ? discountAmount(orderBase, orderDiscount) : 0
  if (order > orderBase) {
    problem = 'Diskon pesanan melebihi nilai pesanan.'
    order = orderBase
  }
  const totals = calculateTotals(billable, toChargeSettings(charges, withService), order)
  return { ...totals, lines, orderBase, orderDiscount: order, complimentValue, problem }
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
