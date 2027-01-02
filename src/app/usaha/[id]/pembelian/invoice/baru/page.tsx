import { ArrowLeft, ChevronRight } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { formatDay } from '@/lib/purchasing'
import { PURCHASE_BUCKET } from '@/lib/receiving'
import { requireInventory } from '@/lib/supabase/inventory'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'
import { OutletLinks } from '../../outlet-links'
import { InvoiceForm, type ReceiptPhoto, type UnbilledLine } from '../invoice-form'

/** Verifikasi invoice: pilih outlet, vendor, lalu barang GR yang ditagih. */
export default async function NewInvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ outlet?: string; vendor?: string }>
}) {
  const { id } = await params
  const { supabase } = await requireUser()
  await requireInventory(supabase, id)
  const [can, outlets, chosen, query] = await Promise.all([
    supabase.rpc('can_i', { target_business: id, target_permission: 'verify_invoice' }),
    supabase.from('outlets').select('id, code, name').eq('business_id', id).eq('active', true).order('code'),
    chosenOutlet(id),
    searchParams,
  ])
  if (can.data !== true) notFound()
  if (outlets.error) throw new Error('Data tidak bisa dimuat')
  const wanted = query.outlet ?? chosen ?? (outlets.data.length === 1 ? outlets.data[0]!.id : null)
  const outlet = outlets.data.find(o => o.id === wanted)
  const base = `/usaha/${id}/pembelian/invoice`
  const back = (
    <Link href={base} className="small inline-flex items-center gap-1 font-semibold text-brand">
      <ArrowLeft className="size-4" />
      Invoice Pembelian
    </Link>
  )
  if (!outlet) {
    return (
      <div className="space-y-6">
        {back}
        <PageTitle title="Verifikasi Invoice">Pilih outlet penerima barang.</PageTitle>
        <OutletLinks outlets={outlets.data} href={o => `${base}/baru?outlet=${o}`} />
      </div>
    )
  }

  const [unbilled, vendors] = await Promise.all([
    supabase.rpc('unbilled_receipt_lines', { target_outlet: outlet.id }),
    supabase.from('vendors').select('id, name, term_days').eq('business_id', id).order('name'),
  ])
  if (unbilled.error || vendors.error) throw new Error('Data tidak bisa dimuat')
  const lines = (unbilled.data as (UnbilledLine & { vendor_id: string; received_on: string })[]).map(l => ({ ...l, day: formatDay(l.received_on) }))
  const vendor = vendors.data.find(v => v.id === query.vendor)
  const canRead = (await supabase.rpc('ai_read_available')).data === true
  const billable = vendor ? lines.filter(l => l.vendor_id === vendor.id) : []
  const photos: ReceiptPhoto[] = []
  if (billable.length) {
    const found = await supabase
      .from('goods_receipt_photos')
      .select('id, receipt_id, kind, path')
      .in('receipt_id', [...new Set(billable.map(l => l.receipt_id))])
      .in('kind', ['nota', 'invoice'])
    const paths = (found.data ?? []).map(p => p.path)
    const links = paths.length ? ((await supabase.storage.from(PURCHASE_BUCKET).createSignedUrls(paths, 3600)).data ?? []) : []
    for (const p of found.data ?? []) {
      const url = links.find(l => l.path === p.path)?.signedUrl
      const number = billable.find(l => l.receipt_id === p.receipt_id)!.receipt_number
      if (url) photos.push({ ...p, kind: p.kind as ReceiptPhoto['kind'], receipt_number: number, url })
    }
  }

  return (
    <div className="space-y-6">
      {back}
      {vendor ? (
        <>
          <PageTitle title="Verifikasi Invoice">
            {vendor.name} · {outlet.name}. Isi sesuai invoice; harga awal terisi dari PO atau penerimaan.
          </PageTitle>
          <InvoiceForm business={id} outlet={outlet.id} vendor={vendor.id} term={vendor.term_days} lines={billable} photos={photos} canRead={canRead} />
        </>
      ) : (
        <>
          <PageTitle title="Verifikasi Invoice">Vendor yang barangnya sudah diterima di {outlet.name} dan belum ditagih.</PageTitle>
          {lines.length === 0 ? (
            <p className="small text-ink-muted">Tidak ada penerimaan yang menunggu invoice.</p>
          ) : (
            <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
              {vendors.data
                .filter(v => lines.some(l => l.vendor_id === v.id))
                .map(v => (
                  <li key={v.id}>
                    <Link
                      href={`${base}/baru?outlet=${outlet.id}&vendor=${v.id}`}
                      className="flex items-center gap-3 px-4 py-3 hover:bg-surface-100 focus-visible:bg-surface-100"
                    >
                      <span className="min-w-0 flex-1 font-semibold">{v.name}</span>
                      <span className="small text-ink-muted">{lines.filter(l => l.vendor_id === v.id).length} barang</span>
                      <ChevronRight className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
