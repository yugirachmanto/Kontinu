import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { BackLink } from '../back-link'
import { CountForm } from '../count-form'
import { loadPetty } from '../load'

export default async function CountPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ outlet?: string }> }) {
  const { id } = await params
  const { outlet, data } = await loadPetty(id, (await searchParams).outlet)
  if (!outlet || !data || !(data.can.hold || data.can.approve) || !data.fund) notFound()

  return (
    <div className="space-y-6">
      <BackLink business={id} outlet={outlet.id} />
      <PageTitle title="Hitung Fisik">{outlet.name}. Hitung uang tunai dan saldo digital petty cash, minimal sebulan sekali.</PageTitle>
      <CountForm business={id} outlet={outlet.id} book={data.cash} />
    </div>
  )
}
