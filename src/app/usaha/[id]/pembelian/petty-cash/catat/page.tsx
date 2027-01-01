import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { BackLink } from '../back-link'
import { ExpenseForm } from '../expense-form'
import { loadPetty } from '../load'

export default async function ExpensePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ outlet?: string }> }) {
  const { id } = await params
  const { outlet, data } = await loadPetty(id, (await searchParams).outlet)
  if (!outlet || !data?.can.hold || !data.fund) notFound()

  return (
    <div className="space-y-6">
      <BackLink business={id} outlet={outlet.id} />
      <PageTitle title="Catat Pengeluaran">{outlet.name}. Bila saldo kurang, sisanya tercatat di AP - PC.</PageTitle>
      <ExpenseForm business={id} outlet={outlet.id} today={data.today} noPhotoLimit={data.no_photo_limit} categories={data.categories.filter(c => c.active)} receipts={data.receipts ?? []} />
    </div>
  )
}
