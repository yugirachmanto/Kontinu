import { ChevronRight, Plus } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { PageTitle } from '@/components/page-title'
import { formatDay, rupiah } from '@/lib/purchasing'
import { invoiceStatusLabel, type InvoiceStatus } from '@/lib/receiving'
import { requireInventory } from '@/lib/supabase/inventory'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'
import { saveTolerance } from '../receiving-actions'
import { PurchaseFlow } from '../flow'

/** Daftar invoice pembelian (tahap P2a) dan toleransi selisih harga (pemilik). */
export default async function InvoicesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, user } = await requireUser()
  await requireInventory(supabase, id)
  const [verify, buy, revenue, chosen, me] = await Promise.all([
    supabase.rpc('can_i', { target_business: id, target_permission: 'verify_invoice' }),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_purchasing' }),
    supabase.rpc('can_i', { target_business: id, target_permission: 'view_revenue' }),
    chosenOutlet(id),
    supabase.from('memberships').select('role, active').eq('business_id', id).eq('user_id', user.id).maybeSingle(),
  ])
  if (verify.data !== true && buy.data !== true && revenue.data !== true) notFound()
  let query = supabase
    .from('purchase_invoices')
    .select('id, number, outlet_id, vendor_id, status, total, invoice_date, due_date')
    .eq('business_id', id)
    .order('created_at', { ascending: false })
    .limit(100)
  if (chosen) query = query.eq('outlet_id', chosen)
  const [invoices, outlets, vendors, settings] = await Promise.all([
    query,
    supabase.from('outlets').select('id, name').eq('business_id', id),
    supabase.from('vendors').select('id, name').eq('business_id', id),
    supabase.from('purchase_settings').select('tolerance_bps').eq('business_id', id).maybeSingle(),
  ])
  if (invoices.error || outlets.error || vendors.error) throw new Error('Data tidak bisa dimuat')
  const outletName = new Map(outlets.data.map(o => [o.id, o.name]))
  const vendorName = new Map(vendors.data.map(v => [v.id, v.name]))
  const base = `/usaha/${id}/pembelian/invoice`

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex-1">
          <PageTitle title="Invoice Pembelian">Invoice vendor dicocokkan dengan barang yang sudah diterima.</PageTitle>
        </div>
        {verify.data === true && (
          <Link href={`${base}/baru`} className="btn btn-primary">
            <Plus className="size-4" />
            Verifikasi Invoice
          </Link>
        )}
      </div>
      <PurchaseFlow business={id} current="invoice" />
      {invoices.data.length === 0 ? (
        <p className="small text-ink-muted">Belum ada invoice.</p>
      ) : (
        <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
          {invoices.data.map(v => (
            <li key={v.id}>
              <Link href={`${base}/${v.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-100 focus-visible:bg-surface-100">
                <span className="min-w-0 flex-1">
                  <span className="block font-mono font-semibold">{v.number}</span>
                  <span className="small text-ink-muted">
                    {vendorName.get(v.vendor_id)} · {outletName.get(v.outlet_id)} · {formatDay(v.invoice_date)}
                    {v.due_date && ` · jatuh tempo ${formatDay(v.due_date)}`}
                  </span>
                </span>
                <span className="font-mono">{rupiah(v.total)}</span>
                <span className={`tag ${v.status === 'pending_approval' ? 'tag-warn' : v.status === 'verified' ? 'tag-ok' : ''}`}>
                  {invoiceStatusLabel[v.status as InvoiceStatus]}
                </span>
                <ChevronRight className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {me.data?.role === 'owner' && me.data.active && (
        <section className="space-y-3 rounded-md border border-line bg-surface-200 p-4">
          <h2 className="heading">Toleransi Selisih Harga</h2>
          <ActionForm action={saveTolerance} submit="Simpan Toleransi">
            <input type="hidden" name="business" value={id} />
            <label className="block">
              Perlu Persetujuan di Atas (%)
              <input
                className="field"
                name="tolerance"
                inputMode="decimal"
                defaultValue={String((settings.data?.tolerance_bps ?? 1000) / 100).replace('.', ',')}
              />
              <span className="hint">Dihitung per barang, untuk harga yang naik maupun turun.</span>
            </label>
          </ActionForm>
        </section>
      )}
    </div>
  )
}
