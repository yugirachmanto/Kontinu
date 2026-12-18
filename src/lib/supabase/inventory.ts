import { notFound } from 'next/navigation'
import { todayIn } from '@/lib/dashboard'
import { activeProducts } from '@/lib/products'
import type { requireUser } from './server'

type Client = Awaited<ReturnType<typeof requireUser>>['supabase']

/**
 * Halaman Inventory (Item Master, Satuan): hanya bila produk Inventory aktif. Mengembalikan apakah
 * pengguna boleh mengubah; hanya untuk tampilan, database yang menolak.
 */
export async function requireInventory(supabase: Client, businessId: string): Promise<{ canEdit: boolean }> {
  const [subs, can] = await Promise.all([
    supabase.from('subscriptions').select('product, active_until').eq('business_id', businessId),
    supabase.rpc('can_i', { target_business: businessId, target_permission: 'manage_items' }),
  ])
  if (!activeProducts(subs.data ?? [], todayIn('Asia/Jakarta')).has('purchasing_inventory')) notFound()
  return { canEdit: can.data === true }
}
