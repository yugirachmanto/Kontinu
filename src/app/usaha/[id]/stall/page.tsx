import { ChevronRight } from 'lucide-react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireAnyPermission } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'

/**
 * Stall di grup Master. Stall diatur per outlet di tab Stall halaman outlet; halaman ini hanya
 * memilih outletnya. Satu outlet langsung dibuka.
 */
export default async function StallPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase } = await requireUser()
  await requireAnyPermission(supabase, id, ['manage_menu'])
  const [outlets, stations] = await Promise.all([
    supabase.from('outlets').select('id, code, name').eq('business_id', id).eq('active', true).order('code'),
    supabase.from('stations').select('outlet_id, name, active').eq('business_id', id).order('position').order('name'),
  ])
  if (outlets.error || stations.error) throw new Error('Data tidak bisa dimuat')
  const stallOf = (outletId: string) => `/usaha/${id}/outlet/${outletId}/stall`
  if (outlets.data.length === 1) redirect(stallOf(outlets.data[0]!.id))

  const activeOf = (outletId: string) => stations.data.filter(s => s.outlet_id === outletId && s.active)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="title">Stall</h1>
        <p className="small mt-1 text-ink-muted">Stall adalah tempat kertas CO dicetak. Stall diatur per outlet; pilih outletnya.</p>
      </div>
      {outlets.data.length === 0 ? (
        <p className="small text-ink-muted">Belum ada outlet aktif yang bisa Anda atur.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface-200">
          {outlets.data.map(outlet => {
            const active = activeOf(outlet.id)
            return (
              <li key={outlet.id}>
                <Link href={stallOf(outlet.id)} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-100 focus-visible:bg-surface-100">
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">
                      {outlet.name} <span className="small font-normal text-ink-muted">{outlet.code}</span>
                    </span>
                    <span className="small block text-ink-muted">
                      {active.length} stall aktif{active.length > 0 ? `: ${active.map(s => s.name).join(', ')}` : ''}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
