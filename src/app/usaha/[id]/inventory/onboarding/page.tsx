import Link from 'next/link'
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
          Mulai dari Item Master: tambah item satu per satu atau impor dari Excel. BoM dan stok menyusul; tim Kontinu akan menghubungi Anda untuk
          langkah berikutnya.
        </p>
        <div className="mt-4 flex justify-center gap-2">
          <Link href={`/usaha/${id}/satuan`} className="btn">
            Satuan
          </Link>
          <Link href={`/usaha/${id}/item`} className="btn btn-primary">
            Buka Item Master
          </Link>
        </div>
      </div>
    </div>
  )
}
