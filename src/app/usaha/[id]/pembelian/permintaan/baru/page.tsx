import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { businessDateAt } from '@/lib/outbox'
import { requireInventory } from '@/lib/supabase/inventory'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'
import { itemChoices } from '../../data'
import { OutletLinks } from '../../outlet-links'
import { RequestForm } from '../request-form'

export default async function NewRequestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ outlet?: string }> }) {
  const { id } = await params
  const { supabase } = await requireUser()
  await requireInventory(supabase, id)
  const [can, outlets, chosen] = await Promise.all([
    supabase.rpc('can_i', { target_business: id, target_permission: 'create_request' }),
    supabase.from('outlets').select('id, code, name, timezone, day_cutoff_minutes').eq('business_id', id).eq('active', true).order('code'),
    chosenOutlet(id),
  ])
  if (can.data !== true) notFound()
  if (outlets.error) throw new Error('Data tidak bisa dimuat')
  const wanted = (await searchParams).outlet ?? chosen ?? (outlets.data.length === 1 ? outlets.data[0]!.id : null)
  const outlet = outlets.data.find(o => o.id === wanted)
  const base = `/usaha/${id}/pembelian/permintaan`
  const stale = outlet ? Number((await supabase.rpc('stale_receipt_drafts', { target_outlet: outlet.id, older_than_days: 7 })).data ?? 0) : 0
  return (
    <div className="space-y-6">
      <Link href={base} className="small inline-flex items-center gap-1 font-semibold text-brand">
        <ArrowLeft className="size-4" />
        Store Request
      </Link>
      <PageTitle title="Buat Store Request">{outlet ? `Permintaan barang untuk ${outlet.name}.` : 'Pilih outlet yang meminta barang.'}</PageTitle>
      {stale > 0 && (
        <p role="status" className="small rounded-md border border-amber/40 bg-amber/10 p-3">
          {stale} penerimaan barang di outlet ini masih Draf lebih dari 7 hari, jadi stoknya belum masuk. Periksa dulu agar tidak memesan dua kali.{' '}
          <Link href={`/usaha/${id}/pembelian/penerimaan`} className="font-semibold text-brand">
            Lihat Penerimaan
          </Link>
        </p>
      )}
      {outlet ? (
        <RequestForm business={id} outlet={outlet.id} request={null} items={await itemChoices(supabase, id, outlet.id)} today={businessDateAt(new Date(), outlet.timezone, outlet.day_cutoff_minutes)} />
      ) : (
        <OutletLinks outlets={outlets.data} href={o => `${base}/baru?outlet=${o}`} />
      )}
    </div>
  )
}
