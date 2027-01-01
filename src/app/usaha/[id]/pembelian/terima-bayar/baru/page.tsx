import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { OutletLinks } from '../../outlet-links'
import { itemChoices } from '../../data'
import { loadDirect } from '../load'
import { DirectForm } from './form'

export default async function NewDirectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ outlet?: string }> }) {
  const { id } = await params
  const { supabase, outlets, outlet, data } = await loadDirect(id, (await searchParams).outlet)
  const base = `/usaha/${id}/pembelian/terima-bayar`
  const back = (
    <Link href={outlet ? `${base}?outlet=${outlet.id}` : base} className="small inline-flex items-center gap-1 font-semibold text-brand">
      <ArrowLeft className="size-4" />
      Terima dan Bayar
    </Link>
  )
  if (!outlet || !data) {
    return (
      <div className="space-y-6">
        {back}
        <PageTitle title="Catat Pembelian">Pilih outlet yang menerima.</PageTitle>
        <OutletLinks outlets={outlets} href={o => `${base}/baru?outlet=${o}`} />
      </div>
    )
  }
  if (!data.can.buy) notFound()
  const items = await itemChoices(supabase, id, outlet.id)

  return (
    <div className="space-y-6">
      {back}
      <PageTitle title="Catat Pembelian">Untuk {outlet.name}. Harga diisi sesuai nota.</PageTitle>
      <DirectForm
        business={id}
        outlet={outlet.id}
        items={items}
        vendors={data.vendors.map(({ id: value, name: label, ...account }) => ({ value, label, ...account }))}
        accounts={data.bank_accounts.map(a => ({ value: a.id, label: a.name }))}
        bank={data.can.bank}
      />
    </div>
  )
}
