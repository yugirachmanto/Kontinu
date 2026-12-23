/**
 * Harga jual dengan tanggal mulai berlaku (tahap H1). Cermin app.base_price_on, app.outlet_price_on, dan
 * app.special_price_on di database. Kolom harga yang lama (menu_items.price, outlet_menu_items.price,
 * channel_item_prices.price) adalah harga awal: dipakai sampai jadwal pertama berlaku. Sesudah itu harga di sebuah
 * tanggal adalah baris jadwal terbaru yang tanggal mulainya sudah lewat.
 */

export type PriceLevel = 'base' | 'outlet' | 'channel'

export interface PriceChange {
  menu_item_id: string
  level: PriceLevel
  outlet_id: string | null
  channel_id: string | null
  /** Kosong: harga outlet ikut harga dasar, atau harga kanal ikut hitungan outlet dan markup. */
  price: number | null
  /** Tanggal hari bisnis, "2026-12-24". */
  valid_from: string
}

type Scope = Pick<PriceChange, 'menu_item_id' | 'level' | 'outlet_id' | 'channel_id'>

/** Perubahan terbaru di lapis ini yang sudah berlaku pada tanggal itu. */
export function changeOn(changes: readonly PriceChange[], scope: Scope, date: string): PriceChange | undefined {
  let found: PriceChange | undefined
  for (const c of changes) {
    if (c.menu_item_id !== scope.menu_item_id || c.level !== scope.level) continue
    if (c.outlet_id !== scope.outlet_id || c.channel_id !== scope.channel_id) continue
    if (c.valid_from > date) continue
    if (!found || c.valid_from > found.valid_from) found = c
  }
  return found
}

export function basePriceOn(changes: readonly PriceChange[], item: string, date: string, initial: number): number {
  const c = changeOn(changes, { menu_item_id: item, level: 'base', outlet_id: null, channel_id: null }, date)
  return c?.price ?? initial
}

/** Kosong bila ikut harga dasar. */
export function outletPriceOn(changes: readonly PriceChange[], item: string, outlet: string, date: string, initial: number | null): number | null {
  const c = changeOn(changes, { menu_item_id: item, level: 'outlet', outlet_id: outlet, channel_id: null }, date)
  return c ? c.price : initial
}

/** Kosong bila kanal tidak punya harga khusus untuk menu ini. */
export function specialPriceOn(changes: readonly PriceChange[], item: string, channel: string, date: string, initial: number | null): number | null {
  const c = changeOn(changes, { menu_item_id: item, level: 'channel', outlet_id: null, channel_id: channel }, date)
  return c ? c.price : initial
}

/** Perubahan yang belum berlaku pada tanggal itu, paling dekat dulu. */
export const upcoming = (changes: readonly PriceChange[], date: string) =>
  changes.filter(c => c.valid_from > date).sort((a, b) => a.valid_from.localeCompare(b.valid_from))
