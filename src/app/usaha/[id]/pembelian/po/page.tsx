import { ChevronRight, Plus } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { PageTitle } from '@/components/page-title'
import { orderStatusLabel, rupiah, type OrderStatus } from '@/lib/purchasing'
import { requireInventory } from '@/lib/supabase/inventory'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'
import { savePoLimit } from '../actions'
import { PurchaseFlow } from '../flow'

/** Daftar Purchase Order (tahap P1) dan batas nilai persetujuan (pemilik). */
export default async function OrdersPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, user } = await requireUser()
  await requireInventory(supabase, id)
  const [buy, view, chosen, me] = await Promise.all([
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_purchasing' }),
    supabase.rpc('can_i', { target_business: id, target_permission: 'view_revenue' }),
    chosenOutlet(id),
    supabase.from('memberships').select('role, active').eq('business_id', id).eq('user_id', user.id).maybeSingle(),
  ])
  if (buy.data !== true && view.data !== true) notFound()
  const isOwner = me.data?.role === 'owner' && me.data.active
  let query = supabase
    .from('purchase_orders')
    .select('id, number, outlet_id, vendor_id, status, total, created_at')
    .eq('business_id', id)
    .order('created_at', { ascending: false })
    .limit(100)
  if (chosen) query = query.eq('outlet_id', chosen)
  const [orders, outlets, vendors, settings] = await Promise.all([
    query,
    supabase.from('outlets').select('id, name').eq('business_id', id),
    supabase.from('vendors').select('id, name').eq('business_id', id),
    supabase.from('purchase_settings').select('po_limit').eq('business_id', id).maybeSingle(),
  ])
  if (orders.error || outlets.error || vendors.error) throw new Error('Data tidak bisa dimuat')
  const outletName = new Map(outlets.data.map(o => [o.id, o.name]))
  const vendorName = new Map(vendors.data.map(v => [v.id, v.name]))
  const base = `/usaha/${id}/pembelian/po`

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex-1">
          <PageTitle title="Purchase Order">Pesanan ke vendor, dibuat dari Store Request yang sudah disetujui.</PageTitle>
        </div>
        {buy.data === true && (
          <Link href={`${base}/baru`} className="btn btn-primary">
            <Plus className="size-4" />
            Buat PO
          </Link>
        )}
      </div>
      <PurchaseFlow business={id} current="po" />
      {orders.data.length === 0 ? (
        <p className="small text-ink-muted">Belum ada Purchase Order.</p>
      ) : (
        <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
          {orders.data.map(o => (
            <li key={o.id}>
              <Link href={`${base}/${o.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-100 focus-visible:bg-surface-100">
                <span className="min-w-0 flex-1">
                  <span className="block font-mono font-semibold">{o.number}</span>
                  <span className="small text-ink-muted">
                    {vendorName.get(o.vendor_id)} · {outletName.get(o.outlet_id)}
                  </span>
                </span>
                <span className="font-mono">{rupiah(o.total)}</span>
                <span className={`tag ${o.status === 'pending_approval' ? 'tag-warn' : o.status === 'sent' ? 'tag-ok' : ''}`}>
                  {orderStatusLabel[o.status as OrderStatus]}
                </span>
                <ChevronRight className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {isOwner && (
        <section className="space-y-3 rounded-md border border-line bg-surface-200 p-4">
          <h2 className="heading">Batas Nilai PO</h2>
          <ActionForm action={savePoLimit} submit="Simpan Batas">
            <input type="hidden" name="business" value={id} />
            <label className="block">
              Perlu Persetujuan Pemilik di Atas (Rp)
              <input
                className="field"
                name="po_limit"
                inputMode="numeric"
                defaultValue={settings.data?.po_limit ? String(Number(settings.data.po_limit)) : ''}
              />
              <span className="hint">Kosongkan bila tidak perlu batas.</span>
            </label>
          </ActionForm>
        </section>
      )}
    </div>
  )
}
