import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { loadDirect } from '../load'
import { LimitForm } from './limit-form'

export default async function DirectLimitPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ outlet?: string }> }) {
  const { id } = await params
  const { outlet, data } = await loadDirect(id, (await searchParams).outlet)
  if (!outlet || !data?.can.owner) notFound()

  return (
    <div className="space-y-6">
      <Link href={`/usaha/${id}/pembelian/terima-bayar?outlet=${outlet.id}`} className="small inline-flex items-center gap-1 font-semibold text-brand">
        <ArrowLeft className="size-4" />
        Terima dan Bayar
      </Link>
      <PageTitle title="Batas Terima dan Bayar">Berlaku untuk semua outlet; batas per hari dihitung di tiap outlet.</PageTitle>
      <LimitForm business={id} limit={data.limit} daily={data.daily_limit} />
    </div>
  )
}
