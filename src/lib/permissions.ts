import type { Role } from './roles'

export const permissions = ['manage_menu', 'manage_tables', 'manage_charges', 'manage_devices', 'run_shift', 'close_day', 'take_payment', 'view_sales', 'view_revenue', 'give_discount', 'give_compliment', 'void_sale', 'reopen_day', 'manage_receipt', 'manage_seating', 'take_order', 'manage_items', 'manage_stock', 'approve_count', 'manage_accounting', 'create_request', 'approve_request', 'manage_purchasing', 'receive_goods', 'verify_invoice', 'pay_vendor', 'petty_cash', 'approve_petty_cash', 'approve_own_petty_cash', 'direct_purchase'] as const
export type Permission = (typeof permissions)[number]

export const permissionName: Record<Permission, string> = {
  manage_menu: 'Ubah Menu dan Harga',
  manage_tables: 'Atur Meja dan Area',
  manage_charges: 'Atur Pajak & Service',
  manage_devices: 'Kelola Perangkat',
  run_shift: 'Buka dan Tutup Shift',
  close_day: 'Settlement',
  take_payment: 'Terima Pembayaran',
  view_sales: 'Lihat Penjualan',
  view_revenue: 'Lihat Ringkasan Lengkap',
  give_discount: 'Beri Diskon',
  give_compliment: 'Beri Compliment',
  void_sale: 'Void Penjualan',
  reopen_day: 'Buka Ulang Hari',
  manage_receipt: 'Atur Struk',
  manage_seating: 'Atur Tempat Duduk',
  take_order: 'Kirim Pesanan dari HP',
  manage_items: 'Kelola Item Master',
  manage_stock: 'Kelola Stok',
  approve_count: 'Setujui Opname',
  manage_accounting: 'Kelola Accounting',
  create_request: 'Buat Store Request',
  approve_request: 'Setujui Store Request',
  manage_purchasing: 'Kelola Purchasing',
  receive_goods: 'Terima Barang',
  verify_invoice: 'Verifikasi Invoice',
  pay_vendor: 'Bayar Vendor',
  petty_cash: 'Pegang Petty Cash',
  approve_petty_cash: 'Setujui Petty Cash',
  approve_own_petty_cash: 'Setujui Petty Cash Sendiri',
  direct_purchase: 'Terima dan Bayar',
}

/** Peran yang izinnya bisa diatur. Pemilik selalu boleh semuanya. */
export const configurableRoles = ['manager', 'cashier', 'waiter'] as const satisfies readonly Role[]
export type ConfigurableRole = (typeof configurableRoles)[number]

/** Cermin app.default_permission di database; hanya untuk tampilan. */
export const defaultPermission: Record<Permission, Record<ConfigurableRole, boolean>> = {
  manage_menu: { manager: true, cashier: false, waiter: false },
  manage_tables: { manager: true, cashier: false, waiter: false },
  manage_charges: { manager: false, cashier: false, waiter: false },
  manage_devices: { manager: true, cashier: false, waiter: false },
  run_shift: { manager: true, cashier: true, waiter: false },
  close_day: { manager: true, cashier: true, waiter: false },
  take_payment: { manager: true, cashier: true, waiter: false },
  view_sales: { manager: true, cashier: true, waiter: false },
  view_revenue: { manager: true, cashier: false, waiter: false },
  give_discount: { manager: true, cashier: false, waiter: false },
  give_compliment: { manager: true, cashier: false, waiter: false },
  void_sale: { manager: true, cashier: false, waiter: false },
  reopen_day: { manager: false, cashier: false, waiter: false },
  manage_receipt: { manager: true, cashier: false, waiter: false },
  manage_seating: { manager: true, cashier: true, waiter: true },
  take_order: { manager: true, cashier: true, waiter: true },
  manage_items: { manager: true, cashier: false, waiter: false },
  manage_stock: { manager: true, cashier: false, waiter: false },
  approve_count: { manager: true, cashier: false, waiter: false },
  manage_accounting: { manager: false, cashier: false, waiter: false },
  create_request: { manager: true, cashier: false, waiter: false },
  approve_request: { manager: true, cashier: false, waiter: false },
  manage_purchasing: { manager: false, cashier: false, waiter: false },
  receive_goods: { manager: true, cashier: false, waiter: false },
  verify_invoice: { manager: false, cashier: false, waiter: false },
  pay_vendor: { manager: false, cashier: false, waiter: false },
  petty_cash: { manager: true, cashier: false, waiter: false },
  approve_petty_cash: { manager: false, cashier: false, waiter: false },
  approve_own_petty_cash: { manager: false, cashier: false, waiter: false },
  direct_purchase: { manager: true, cashier: false, waiter: false },
}

export const isPermission = (value: string): value is Permission => (permissions as readonly string[]).includes(value)

/** Pilihan pengecualian per orang: ikut peran, selalu boleh, atau tidak boleh. */
export type Override = 'role' | 'allow' | 'deny'

export function parseOverride(value: string): boolean | null | undefined {
  if (value === 'role') return null
  if (value === 'allow') return true
  if (value === 'deny') return false
  return undefined
}
