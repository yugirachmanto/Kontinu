import { requireUser } from '@/lib/supabase/server'
import { Cashier } from './cashier'

/** Aplikasi kasir di perangkat terpasang: buka shift, jual, tutup shift; tetap jalan tanpa internet. */
export default async function CashierPage() {
  const { user } = await requireUser()
  return <Cashier email={user.email ?? ''} userId={user.id} />
}
