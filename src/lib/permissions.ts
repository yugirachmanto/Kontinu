import type { Role } from './roles'

export const permissions = ['manage_menu', 'manage_tables', 'manage_charges'] as const
export type Permission = (typeof permissions)[number]

export const permissionName: Record<Permission, string> = {
  manage_menu: 'Ubah menu dan harga',
  manage_tables: 'Atur meja dan area',
  manage_charges: 'Atur pajak & service',
}

/** Peran yang izinnya bisa diatur. Pemilik selalu boleh semuanya. */
export const configurableRoles = ['manager', 'cashier', 'waiter'] as const satisfies readonly Role[]
export type ConfigurableRole = (typeof configurableRoles)[number]

/** Cermin app.default_permission di database; hanya untuk tampilan. */
export const defaultPermission: Record<Permission, Record<ConfigurableRole, boolean>> = {
  manage_menu: { manager: true, cashier: false, waiter: false },
  manage_tables: { manager: true, cashier: false, waiter: false },
  manage_charges: { manager: false, cashier: false, waiter: false },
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
