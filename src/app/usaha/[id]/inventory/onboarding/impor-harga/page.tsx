import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { businessToday } from '@/lib/bom'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'
import { ImportCost } from '../import-cost'

/** Impor Harga Awal dari Excel (tahap I3a). */
export default async function ImportHargaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, user } = await requireUser()
  const { canEdit } = await requireInventory(supabase, id)
  if (!canEdit) redirect(`/usaha/${id}/inventory/onboarding`)
  const [outlets, earliest, me] = await Promise.all([
    supabase.from('outlets').select('timezone, day_cutoff_minutes').eq('business_id', id).eq('active', true),
    supabase.rpc('cost_earliest', { target_business: id }),
    supabase.from('memberships').select('role, active').eq('business_id', id).eq('user_id', user.id).maybeSingle(),
  ])
  const today = businessToday(outlets.data ?? [])
  const role = me.data?.active ? me.data.role : null

  return (
    <div className="space-y-6">
      <Link href={`/usaha/${id}/inventory/onboarding`} className="small inline-flex items-center gap-1 font-semibold text-brand">
        <ArrowLeft className="size-4" />
        Onboarding Inventory
      </Link>
      <PageTitle title="Impor Harga Awal dari Excel">
        Harga per satuan untuk banyak item sekaligus. Diperiksa dulu dan baru disimpan setelah Anda menyetujui; semua tersimpan atau tidak sama
        sekali.
      </PageTitle>
      <ImportCost
        business={id}
        mode="harga"
        today={today}
        earliest={(earliest.data as string | null) ?? today}
        canApprove={role === 'owner' || role === 'manager'}
      />
    </div>
  )
}
