import { notFound } from 'next/navigation'
import type { DirectView } from '@/lib/direct'
import { requireInventory } from '@/lib/supabase/inventory'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'

/** Outlet yang dipilih dan data Terima dan Bayar outlet itu; database yang memeriksa izinnya. */
export async function loadDirect(business: string, wantedOutlet: string | undefined) {
  const { supabase } = await requireUser()
  await requireInventory(supabase, business)
  const [outlets, chosen] = await Promise.all([
    supabase.from('outlets').select('id, code, name').eq('business_id', business).eq('active', true).order('code'),
    chosenOutlet(business),
  ])
  if (outlets.error) throw new Error('Data tidak bisa dimuat')
  const wanted = wantedOutlet ?? chosen ?? (outlets.data.length === 1 ? outlets.data[0]!.id : null)
  const outlet = outlets.data.find(o => o.id === wanted)
  let data: DirectView | null = null
  if (outlet) {
    const found = await supabase.rpc('direct_purchase_view', { target_outlet: outlet.id })
    if (found.error?.code === '42501') notFound()
    if (found.error) throw new Error('Data tidak bisa dimuat')
    data = found.data as DirectView
  }
  return { supabase, outlets: outlets.data, outlet, data }
}
