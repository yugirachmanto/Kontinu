import { redirect } from 'next/navigation'
import { isAdminOnly } from '@/lib/supabase/admin-only'
import { requireUser } from '@/lib/supabase/server'
import { Cashier } from './cashier'

/** Aplikasi kasir di perangkat terpasang: buka shift, jual, tutup shift; tetap jalan tanpa internet. */
export default async function CashierPage() {
  const { supabase, user } = await requireUser()
  // Aplikasi terpasang selalu dibuka ke sini, termasuk oleh super admin.
  if (await isAdminOnly(supabase, user.id)) redirect('/admin')
  return <Cashier email={user.email ?? ''} userId={user.id} />
}
