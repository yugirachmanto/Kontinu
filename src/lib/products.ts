/** Produk Kontinu per usaha (tabel subscriptions) dan nama grupnya di sidebar (blueprint 16 Desember). */

export const products = ['pos', 'purchasing_inventory', 'accounting', 'crm', 'hris'] as const
export type Product = (typeof products)[number]

export const productName: Record<Product, string> = {
  pos: 'POS',
  purchasing_inventory: 'Inventory',
  accounting: 'Accounting',
  crm: 'CRM',
  hris: 'HRIS',
}

/** Nama grup produk di sidebar dan di kotak modul Beranda. */
export const productGroup: Record<Product, string> = {
  pos: 'Outlet Operation',
  purchasing_inventory: 'Procurement & Supply Chain',
  accounting: 'Finance & Accounting',
  hris: 'People & Execution',
  crm: 'Marketing & CRM',
}

export interface Subscription {
  product: string
  active_until: string | null
}

/** Produk yang aktif pada tanggal (YYYY-MM-DD): tanpa batas atau berlaku sampai tanggal itu. */
export function activeProducts(subs: Subscription[], today: string): Set<Product> {
  return new Set(
    subs
      .filter(s => (products as readonly string[]).includes(s.product) && (!s.active_until || s.active_until >= today))
      .map(s => s.product as Product),
  )
}
