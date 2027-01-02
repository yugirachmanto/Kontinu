import 'server-only'
import type { BomCosts, MenuCost } from '@/lib/bom'
import { chosenOutlet } from '@/lib/supabase/outlet'
import type { requireUser } from './server'

type Client = Awaited<ReturnType<typeof requireUser>>['supabase']

export interface Costs {
  /** Outlet yang dihitung; null bila Semua Outlet. */
  outlet: string | null
  /** "Semua Outlet" atau "Outlet KNBDG". */
  label: string
  menu: Map<string, MenuCost>
  names: BomCosts['names']
  items: BomCosts['items']
}

/**
 * HPP untuk layar BoM dan Menu, mengikuti pilihan outlet di header. Pengguna dengan satu outlet
 * selalu melihat outlet itu. Kosong bila tidak boleh melihat harga.
 */
export async function loadCosts(supabase: Client, business: string, withItems = false): Promise<Costs | null> {
  const [chosen, outlets] = await Promise.all([
    chosenOutlet(business),
    supabase.from('outlets').select('id, code, active').eq('business_id', business).order('code'),
  ])
  const list = outlets.data ?? []
  const active = list.filter(o => o.active)
  const one = list.find(o => o.id === chosen) ?? (active.length === 1 ? active[0] : undefined)
  const { data, error } = await supabase.rpc('bom_costs', { target_business: business, target_outlet: one?.id ?? null, with_items: withItems })
  if (error) return null
  const costs = data as BomCosts
  return {
    outlet: (one?.id as string | undefined) ?? null,
    label: one ? `Outlet ${one.code}` : 'Semua Outlet',
    menu: new Map(costs.menus.map(m => [m.id, m])),
    names: costs.names,
    items: costs.items,
  }
}
