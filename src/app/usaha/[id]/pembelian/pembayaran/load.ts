import { notFound } from 'next/navigation'
import type { Payables } from '@/lib/payments'
import { requireInventory } from '@/lib/supabase/inventory'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'

/** Izin, outlet yang dipilih, dan data hutang outlet itu untuk ketiga halaman pembayaran. */
export async function loadPayables(business: string, wantedOutlet: string | undefined) {
  const { supabase } = await requireUser()
  await requireInventory(supabase, business)
  const [pay, revenue, outlets, chosen] = await Promise.all([
    supabase.rpc('can_i', { target_business: business, target_permission: 'pay_vendor' }),
    supabase.rpc('can_i', { target_business: business, target_permission: 'view_revenue' }),
    supabase.from('outlets').select('id, code, name').eq('business_id', business).eq('active', true).order('code'),
    chosenOutlet(business),
  ])
  if (pay.data !== true && revenue.data !== true) notFound()
  if (outlets.error) throw new Error('Data tidak bisa dimuat')
  const wanted = wantedOutlet ?? chosen ?? (outlets.data.length === 1 ? outlets.data[0]!.id : null)
  const outlet = outlets.data.find(o => o.id === wanted)
  let data: Payables | null = null
  if (outlet) {
    const found = await supabase.rpc('vendor_payables', { target_outlet: outlet.id })
    if (found.error) throw new Error('Data tidak bisa dimuat')
    data = found.data as Payables
  }
  return { supabase, canPay: pay.data === true, outlets: outlets.data, outlet, data }
}
