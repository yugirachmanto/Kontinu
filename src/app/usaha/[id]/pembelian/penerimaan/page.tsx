import { ChevronRight, Plus } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { formatDay } from '@/lib/purchasing'
import { receiptStatusLabel, type ReceiptStatus } from '@/lib/receiving'
import { formatQty } from '@/lib/stock'
import { requireInventory } from '@/lib/supabase/inventory'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'
import { PurchaseFlow } from '../flow'

interface Unbilled {
  line_id: string
  receipt_id: string
  receipt_number: string
  received_on: string
  item_name: string
  uom: string
  remaining: number
}

/** Daftar Penerimaan Barang (tahap P2a) dan GR yang belum ditagih. */
export default async function ReceiptsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase } = await requireUser()
  await requireInventory(supabase, id)
  const [receive, verify, buy, revenue, chosen] = await Promise.all([
    ...(['receive_goods', 'verify_invoice', 'manage_purchasing', 'view_revenue'] as const).map(p =>
      supabase.rpc('can_i', { target_business: id, target_permission: p }),
    ),
    chosenOutlet(id),
  ] as const)
  const sees = [verify, buy, revenue].some(r => (r as { data: unknown }).data === true)
  const canReceive = (receive as { data: unknown }).data === true
  if (!canReceive && !sees) notFound()
  const outletChosen = chosen as string | null
  let query = supabase
    .from('goods_receipts')
    .select('id, number, outlet_id, vendor_id, order_id, status, no_document, created_at')
    .eq('business_id', id)
    .order('created_at', { ascending: false })
    .limit(100)
  if (outletChosen) query = query.eq('outlet_id', outletChosen)
  const [receipts, outlets, vendors] = await Promise.all([
    query,
    supabase.from('outlets').select('id, name').eq('business_id', id).eq('active', true),
    supabase.from('vendors').select('id, name').eq('business_id', id),
  ])
  if (receipts.error || outlets.error || vendors.error) throw new Error('Data tidak bisa dimuat')
  const outletName = new Map(outlets.data.map(o => [o.id, o.name]))
  const vendorName = new Map(vendors.data.map(v => [v.id, v.name]))
  const unbilled = sees
    ? (
        await Promise.all(
          outlets.data
            .filter(o => !outletChosen || o.id === outletChosen)
            .map(async o => ((await supabase.rpc('unbilled_receipt_lines', { target_outlet: o.id })).data ?? []) as Unbilled[]),
        )
      ).flat()
    : []
  const base = `/usaha/${id}/pembelian/penerimaan`

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex-1">
          <PageTitle title="Penerimaan Barang">Barang yang datang dicatat di sini (GR). Stok bertambah saat GR di-Submit.</PageTitle>
        </div>
        {canReceive && (
          <Link href={`${base}/baru`} className="btn btn-primary">
            <Plus className="size-4" />
            Terima Barang
          </Link>
        )}
      </div>
      <PurchaseFlow business={id} current="penerimaan" />
      {receipts.data.length === 0 ? (
        <p className="small text-ink-muted">Belum ada penerimaan barang.</p>
      ) : (
        <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
          {receipts.data.map(r => (
            <li key={r.id}>
              <Link href={`${base}/${r.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-100 focus-visible:bg-surface-100">
                <span className="min-w-0 flex-1">
                  <span className="block font-mono font-semibold">{r.number}</span>
                  <span className="small text-ink-muted">
                    {vendorName.get(r.vendor_id)} · {outletName.get(r.outlet_id)}
                  </span>
                </span>
                {!r.order_id && <span className="tag">Tanpa PO</span>}
                {r.status === 'submitted' && r.no_document && <span className="tag tag-warn">Tanpa Dokumen</span>}
                <span className={`tag ${r.status === 'draft' ? 'tag-warn' : r.status === 'submitted' ? 'tag-ok' : ''}`}>
                  {receiptStatusLabel[r.status as ReceiptStatus]}
                </span>
                <ChevronRight className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {unbilled.length > 0 && (
        <section className="space-y-2">
          <h2 className="heading">GR Belum Ditagih</h2>
          <div className="overflow-x-auto rounded-md border border-line">
            <table className="data-table w-full">
              <thead>
                <tr>
                  <th>GR</th>
                  <th>Diterima</th>
                  <th>Item</th>
                  <th className="text-right">Belum Ditagih</th>
                </tr>
              </thead>
              <tbody>
                {unbilled.map(l => (
                  <tr key={l.line_id}>
                    <td>
                      <Link href={`${base}/${l.receipt_id}`} className="font-mono font-semibold text-brand">
                        {l.receipt_number}
                      </Link>
                    </td>
                    <td>{formatDay(l.received_on)}</td>
                    <td>{l.item_name}</td>
                    <td className="text-right tabular-nums">
                      {formatQty(l.remaining)} {l.uom}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  )
}
