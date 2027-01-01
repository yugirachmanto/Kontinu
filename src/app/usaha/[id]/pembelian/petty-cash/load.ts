import { notFound } from 'next/navigation'
import type { PettyView } from '@/lib/petty'
import { requireInventory } from '@/lib/supabase/inventory'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'

const day = /^\d{4}-\d{2}-\d{2}$/

/** Izin, outlet yang dipilih, dan data Petty Cash outlet itu. Periode kosong = bulan berjalan. */
export async function loadPetty(business: string, wantedOutlet: string | undefined, from?: string, to?: string) {
  const { supabase } = await requireUser()
  await requireInventory(supabase, business)
  const [hold, approve, revenue, outlets, chosen] = await Promise.all([
    supabase.rpc('can_i', { target_business: business, target_permission: 'petty_cash' }),
    supabase.rpc('can_i', { target_business: business, target_permission: 'approve_petty_cash' }),
    supabase.rpc('can_i', { target_business: business, target_permission: 'view_revenue' }),
    supabase.from('outlets').select('id, code, name').eq('business_id', business).eq('active', true).order('code'),
    chosenOutlet(business),
  ])
  if (hold.data !== true && approve.data !== true && revenue.data !== true) notFound()
  if (outlets.error) throw new Error('Data tidak bisa dimuat')
  const wanted = wantedOutlet ?? chosen ?? (outlets.data.length === 1 ? outlets.data[0]!.id : null)
  const outlet = outlets.data.find(o => o.id === wanted)
  let data: PettyView | null = null
  if (outlet) {
    const found = await supabase.rpc('petty_cash_view', {
      target_outlet: outlet.id,
      from_date: from && day.test(from) ? from : null,
      to_date: to && day.test(to) ? to : null,
    })
    if (found.error) throw new Error('Data tidak bisa dimuat')
    data = found.data as PettyView
  }
  return { supabase, outlets: outlets.data, outlet, data }
}
