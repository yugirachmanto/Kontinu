/** Pilihan outlet global di header back office, disimpan per usaha di cookie browser ini. */

export const allOutlets = 'semua'

export const outletCookie = (businessId: string) => `kontinu_outlet_${businessId}`

/** Nilai cookie yang masih sah untuk daftar outlet ini; selain itu Semua Outlet. */
export function validChoice(value: string | undefined, outletIds: readonly string[]): string {
  return value && outletIds.includes(value) ? value : allOutlets
}
