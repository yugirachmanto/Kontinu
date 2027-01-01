import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { BackLink } from '../back-link'
import { loadPetty } from '../load'
import { CategoryList, FundForm, OpeningForm } from '../settings-forms'

export default async function PettySettingsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ outlet?: string }> }) {
  const { id } = await params
  const { outlet, data } = await loadPetty(id, (await searchParams).outlet)
  if (!outlet || !data || !(data.can.owner || data.can.map)) notFound()

  return (
    <div className="space-y-6">
      <BackLink business={id} outlet={outlet.id} />
      <PageTitle title="Pengaturan Petty Cash">Modal dan saldo awal berlaku per outlet.</PageTitle>
      <p>
        Outlet: <span className="font-semibold">{outlet.name}</span>
      </p>
      {data.can.owner && <FundForm business={id} outlet={outlet.id} fund={data.fund} noPhotoLimit={data.no_photo_limit} />}
      {data.can.owner && data.fund && !data.has_entries && <OpeningForm business={id} outlet={outlet.id} />}
      {data.can.map && data.categories.length > 0 && <CategoryList business={id} categories={data.categories} accounts={data.expense_accounts} />}
    </div>
  )
}
