import { ArrowLeft, ChevronRight } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { businessDateAt } from '@/lib/outbox'
import { amountText, blankRow, type ReceiptRow } from '@/lib/receiving'
import { requireInventory } from '@/lib/supabase/inventory'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'
import { itemChoices } from '../../data'
import { OutletLinks } from '../../outlet-links'
import { loadReceivable } from '../data'
import { ReceiptForm } from '../receipt-form'

/** GR baru: pilih outlet, lalu PO yang datang atau tanpa PO. */
export default async function NewReceiptPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ outlet?: string; po?: string }>
}) {
  const { id } = await params
  const { supabase } = await requireUser()
  await requireInventory(supabase, id)
  const [can, outlets, chosen, query] = await Promise.all([
    supabase.rpc('can_i', { target_business: id, target_permission: 'receive_goods' }),
    supabase.from('outlets').select('id, code, name, timezone, day_cutoff_minutes').eq('business_id', id).eq('active', true).order('code'),
    chosenOutlet(id),
    searchParams,
  ])
  if (can.data !== true) notFound()
  if (outlets.error) throw new Error('Data tidak bisa dimuat')
  const wanted = query.outlet ?? chosen ?? (outlets.data.length === 1 ? outlets.data[0]!.id : null)
  const outlet = outlets.data.find(o => o.id === wanted)
  const base = `/usaha/${id}/pembelian/penerimaan`
  const back = (
    <Link href={base} className="small inline-flex items-center gap-1 font-semibold text-brand">
      <ArrowLeft className="size-4" />
      Penerimaan Barang
    </Link>
  )
  if (!outlet) {
    return (
      <div className="space-y-6">
        {back}
        <PageTitle title="Terima Barang">Pilih outlet yang menerima.</PageTitle>
        <OutletLinks outlets={outlets.data} href={o => `${base}/baru?outlet=${o}`} />
      </div>
    )
  }

  const orders = await loadReceivable(supabase, outlet.id)
  const order = orders.find(o => o.id === query.po)
  if (!order && query.po !== 'tanpa') {
    const row = 'flex items-center gap-3 px-4 py-3 hover:bg-surface-100 focus-visible:bg-surface-100'
    return (
      <div className="space-y-6">
        {back}
        <PageTitle title="Terima Barang">Barang untuk {outlet.name}. Pilih PO-nya, atau tanpa PO untuk belanja mendadak.</PageTitle>
        <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
          {orders.map(o => (
            <li key={o.id}>
              <Link href={`${base}/baru?outlet=${outlet.id}&po=${o.id}`} className={row}>
                <span className="min-w-0 flex-1">
                  <span className="block font-mono font-semibold">{o.number}</span>
                  <span className="small text-ink-muted">{o.vendor}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
              </Link>
            </li>
          ))}
          <li>
            <Link href={`${base}/baru?outlet=${outlet.id}&po=tanpa`} className={row}>
              <span className="min-w-0 flex-1 font-semibold">Tanpa PO</span>
              <ChevronRight className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
            </Link>
          </li>
        </ul>
      </div>
    )
  }

  const [items, vendors, purchased] = await Promise.all([
    itemChoices(supabase, id, outlet.id),
    supabase.from('vendors').select('id, name').eq('business_id', id).eq('active', true).order('name'),
    supabase.rpc('purchased_items', { target_outlet: outlet.id }),
  ])
  const rows: ReceiptRow[] = order
    ? order.lines
        .filter(l => l.received < l.ordered)
        .map(l => {
          const remaining = Math.round((l.ordered - l.received) * 10000) / 10000
          return { ...blankRow(l.order_line_id), order_line_id: l.order_line_id, item_id: l.item_id, uom_id: l.uom_id, name: l.name, uom: l.uom, remaining, qty: amountText(remaining) }
        })
    : [blankRow('awal')]

  return (
    <div className="space-y-6">
      {back}
      <PageTitle title={order ? `Terima ${order.number}` : 'Terima Barang Tanpa PO'}>
        {order ? `${order.vendor} · ${outlet.name}. Cocokkan jumlah dengan barang yang datang.` : `Belanja mendadak untuk ${outlet.name}.`}
      </PageTitle>
      <ReceiptForm
        business={id}
        outlet={outlet.id}
        receipt={null}
        order={order?.id ?? null}
        vendors={(vendors.data ?? []).map(v => ({ value: v.id, label: v.name }))}
        items={items}
        purchased={(purchased.data ?? []) as string[]}
        initial={{ vendor: '', reason: '', note: '', rows }}
        today={businessDateAt(new Date(), outlet.timezone, outlet.day_cutoff_minutes)}
      />
    </div>
  )
}
