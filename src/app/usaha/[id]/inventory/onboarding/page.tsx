import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { todayIn } from '@/lib/dashboard'
import { activeProducts } from '@/lib/products'
import { requireUser } from '@/lib/supabase/server'

/** Tempat onboarding Inventory (tahap I3). Muncul setelah super admin menambah produk Inventory. */
export default async function InventoryOnboardingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase } = await requireUser()
  const { data } = await supabase.from('subscriptions').select('product, active_until').eq('business_id', id)
  if (!activeProducts(data ?? [], todayIn('Asia/Jakarta')).has('purchasing_inventory')) notFound()

  return (
    <div className="space-y-6">
      <PageTitle title="Onboarding Inventory">Langkah awal Inventory: Item Master, satuan, dan BoM untuk menu yang sudah ada.</PageTitle>
      <div className="rounded-lg border border-line bg-surface-200 px-4 py-8 text-center">
        <p className="font-semibold">Inventory sudah aktif untuk usaha ini</p>
        <p className="small mx-auto mt-1 max-w-md text-ink-muted">
          Halaman Item Master, Satuan, BoM, dan stok sedang disiapkan. Tim Kontinu akan menghubungi Anda untuk memulai onboarding.
        </p>
      </div>
    </div>
  )
}
