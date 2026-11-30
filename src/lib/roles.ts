export const roles = ['owner', 'manager', 'cashier', 'waiter'] as const
export type Role = (typeof roles)[number]

export const roleName: Record<Role, string> = {
  owner: 'Pemilik',
  manager: 'Manager',
  cashier: 'Kasir',
  waiter: 'Pelayan',
}
