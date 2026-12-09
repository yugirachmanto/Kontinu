import 'server-only'
import { redirect } from 'next/navigation'
import type { Permission } from '@/lib/permissions'
import type { createClient } from './server'

type Client = Awaited<ReturnType<typeof createClient>>

/** Izin yang membuka pengaturan outlet (tab di halaman outlet). */
export const outletPermissions: readonly Permission[] = ['manage_tables', 'manage_menu', 'manage_charges', 'manage_devices', 'manage_receipt']

/** Izin yang dimiliki pengguna di usaha ini, dari daftar yang ditanyakan. */
export async function myPermissions(supabase: Client, businessId: string, list: readonly Permission[]): Promise<Set<Permission>> {
  const results = await Promise.all(list.map(p => supabase.rpc('can_i', { target_business: businessId, target_permission: p })))
  return new Set(list.filter((_, i) => results[i]!.data === true))
}

/**
 * Halaman back office hanya untuk pemegang salah satu izin ini; selain itu kembali ke
 * Ringkasan (atau `fallback`). Hanya penjaga tampilan: database tetap menolak perubahan.
 */
export async function requireAnyPermission(supabase: Client, businessId: string, list: readonly Permission[], fallback?: string) {
  const mine = await myPermissions(supabase, businessId, list)
  if (mine.size === 0) redirect(fallback ?? `/usaha/${businessId}`)
  return mine
}
