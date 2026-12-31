import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { rupiah } from '@/lib/purchasing'
import { loadPayables } from '../load'
import { RefundForm } from '../refund-form'

export default async function RefundPage({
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
  if (!canPay || !outlet || !data || !vendor || vendor.credit <= 0) notFound()
  const overpaid = data.payments.find(x => x.kind === 'payment' && x.status === 'posted' && x.vendor_id === vendor.id && x.excess > 0)
  const preferred = data.accounts.find(a => overpaid?.sources.some(s => s.name === a.name))?.id

  return (
    <div className="space-y-6">
      <Link href={`/usaha/${id}/pembelian/pembayaran?outlet=${outlet.id}`} className="small inline-flex items-center gap-1 font-semibold text-brand">
        <ArrowLeft className="size-4" />
        Pembayaran Vendor
      </Link>
      <PageTitle title="Terima Pengembalian Vendor">
        {vendor.name} · {outlet.name}. Saldo lebih bayar {rupiah(vendor.credit)}.
      </PageTitle>
      <RefundForm business={id} outlet={outlet.id} vendor={vendor.id} today={data.today} credit={vendor.credit} accounts={data.accounts} preferred={preferred} />
    </div>
  )
}
