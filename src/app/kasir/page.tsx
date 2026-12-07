import { requireUser } from '@/lib/supabase/server'
import { Cashier } from './cashier'

/** Aplikasi kasir di perangkat terpasang. Penjualan menyusul; sekarang buka dan tutup shift. */
export default async function CashierPage() {
  const { user } = await requireUser()
  return <Cashier email={user.email ?? ''} />
}
