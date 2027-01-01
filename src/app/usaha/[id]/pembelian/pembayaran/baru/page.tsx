import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { formatDay } from '@/lib/purchasing'
import { loadPayables } from '../load'
import { PayForm } from '../pay-form'

export default async function NewPaymentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ outlet?: string; vendor?: string }>
}) {
  const { id } = await params
  const query = await searchParams
  const { canPay, outlet, data } = await loadPayables(id, query.outlet)
  const vendor = data?.vendors.find(v => v.id === query.vendor)
  if (!canPay || !outlet || !data || !vendor) notFound()

  return (
    <div className="space-y-6">
      <Link href={`/usaha/${id}/pembelian/pembayaran?outlet=${outlet.id}`} className="small inline-flex items-center gap-1 font-semibold text-brand">
        <ArrowLeft className="size-4" />
        Pembayaran Vendor
      </Link>
      <PageTitle title={`Bayar ${vendor.name}`}>{outlet.name}. Boleh beberapa invoice, sebagian, dan lebih dari satu sumber.</PageTitle>
      <PayForm
        business={id}
        outlet={outlet.id}
        vendor={vendor.id}
        bank={vendor}
        today={data.today}
        credit={vendor.credit}
        accounts={data.accounts}
        petty={data.petty}
        invoices={data.invoices.filter(i => i.vendor_id === vendor.id).map(i => ({ ...i, day: formatDay(i.invoice_date), dueDay: i.due_date ? formatDay(i.due_date) : null }))}
      />
    </div>
  )
}
