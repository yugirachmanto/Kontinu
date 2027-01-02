import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { businessDateAt } from '@/lib/outbox'
import { formatDay } from '@/lib/purchasing'
import { amountText, photoKindLabel, PURCHASE_BUCKET, receiptStatusLabel, type PhotoKind, type ReceiptStatus, blankRow, type ReceiptRow } from '@/lib/receiving'
import { formatQty } from '@/lib/stock'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'
import { itemChoices, memberNames } from '../../data'
import { loadReceivable } from '../data'
import { localDateTime } from '@/lib/stock'
import { ReceiptForm } from '../receipt-form'
import { CancelReceipt } from './cancel'
import { Photos, type Photo } from './photos'

export default async function ReceiptPage({ params }: { params: Promise<{ id: string; gr: string }> }) {
  const { id, gr } = await params
  const { supabase, user } = await requireUser()
  await requireInventory(supabase, id)
  const found = await supabase
    .from('goods_receipts')
    .select('id, number, outlet_id, vendor_id, order_id, status, reason, note, no_document, received_on, created_by, cancel_reason, document_date, late_reason, received_at')
    .eq('business_id', id)
    .eq('id', gr)
    .maybeSingle()
  const receipt = found.data
  if (!receipt) notFound()
  const [lines, photos, outlet, vendor, items, uoms, names, receive, verify] = await Promise.all([
    supabase
      .from('goods_receipt_lines')
      .select('id, item_id, uom_id, order_line_id, qty, bonus, rejected_qty, reject_reason, over_reason, total_price')
      .eq('receipt_id', receipt.id)
      .order('position'),
    supabase.from('goods_receipt_photos').select('id, kind, item_id, path').eq('receipt_id', receipt.id).order('created_at'),
    supabase.from('outlets').select('name, timezone, day_cutoff_minutes').eq('id', receipt.outlet_id).maybeSingle(),
    supabase.from('vendors').select('name').eq('id', receipt.vendor_id).maybeSingle(),
    supabase.from('items').select('id, name').eq('business_id', id),
    supabase.from('uoms').select('id, name').eq('business_id', id),
    memberNames(supabase, [receipt.created_by]),
    supabase.rpc('can_i', { target_business: id, target_permission: 'receive_goods' }),
    supabase.rpc('can_i', { target_business: id, target_permission: 'verify_invoice' }),
  ])
  if (lines.error || photos.error || items.error || uoms.error) throw new Error('Data tidak bisa dimuat')
  const itemName = new Map(items.data.map(i => [i.id, i.name as string]))
  const uomName = new Map(uoms.data.map(u => [u.id, u.name as string]))
  const status = receipt.status as ReceiptStatus
  const mine = receipt.created_by === user.id && receive.data === true
  const editable = status === 'draft' && mine

  const signed = photos.data.length
    ? ((await supabase.storage.from(PURCHASE_BUCKET).createSignedUrls(photos.data.map(p => p.path), 600)).data ?? [])
    : []
  const shown: Photo[] = photos.data.map((p, i) => ({
    id: p.id,
    kind: p.kind as PhotoKind,
    label: p.item_id ? `Ditolak: ${itemName.get(p.item_id) ?? '?'}` : photoKindLabel[p.kind as PhotoKind],
    url: signed[i]?.signedUrl ?? null,
  }))
  const rejected = lines.data.filter(l => Number(l.rejected_qty) > 0).map(l => ({ id: l.item_id, name: itemName.get(l.item_id) ?? '?' }))

  let form = null
  if (editable) {
    const [choices, vendors, purchased, orders] = await Promise.all([
      itemChoices(supabase, id, receipt.outlet_id),
      supabase.from('vendors').select('id, name').eq('business_id', id).eq('active', true).order('name'),
      supabase.rpc('purchased_items', { target_outlet: receipt.outlet_id }),
      receipt.order_id ? loadReceivable(supabase, receipt.outlet_id) : Promise.resolve([]),
    ])
    const order = orders.find(o => o.id === receipt.order_id)
    const saved = (line: (typeof lines.data)[number]) => ({
      qty: amountText(line.qty),
      rejected: Number(line.rejected_qty) > 0 ? amountText(line.rejected_qty) : '',
      rejectReason: line.reject_reason ?? '',
      overReason: line.over_reason ?? '',
      total: line.total_price ? amountText(line.total_price) : '',
    })
    const fromOrder: ReceiptRow[] = (order?.lines ?? [])
      .map(o => {
        const line = lines.data.find(l => l.order_line_id === o.order_line_id && !l.bonus)
        const remaining = Math.round((o.ordered - o.received) * 10000) / 10000
        return {
          ...blankRow(o.order_line_id),
          order_line_id: o.order_line_id,
          item_id: o.item_id,
          uom_id: o.uom_id,
          name: o.name,
          uom: o.uom,
          remaining: Math.max(remaining, 0),
          ...(line ? saved(line) : {}),
        }
      })
      .filter(r => r.remaining > 0 || r.qty !== '')
    const free: ReceiptRow[] = lines.data
      .filter(l => !l.order_line_id || l.bonus)
      .map(l => ({ ...blankRow(l.id, l.bonus), item_id: l.item_id, uom_id: l.uom_id, ...saved(l) }))
    form = (
      <ReceiptForm
        business={id}
        outlet={receipt.outlet_id}
        receipt={receipt.id}
        order={receipt.order_id}
        vendors={(vendors.data ?? []).map(v => ({ value: v.id, label: v.name }))}
        items={choices}
        purchased={(purchased.data ?? []) as string[]}
        initial={{ vendor: receipt.vendor_id, reason: receipt.reason ?? '', note: receipt.note ?? '', rows: [...fromOrder, ...free], documentDate: receipt.document_date, lateReason: receipt.late_reason, receivedTime: receipt.received_at ? localDateTime(receipt.received_at, outlet.data!.timezone).slice(11) : '' }}
        today={businessDateAt(new Date(), outlet.data!.timezone, outlet.data!.day_cutoff_minutes)}
      />
    )
  }

  return (
    <div className="space-y-6">
      <Link href={`/usaha/${id}/pembelian/penerimaan`} className="small inline-flex items-center gap-1 font-semibold text-brand">
        <ArrowLeft className="size-4" />
        Penerimaan Barang
      </Link>
      <PageTitle title={receipt.number}>
        {vendor.data?.name} · {outlet.data?.name} · {receiptStatusLabel[status]}
        {receipt.received_on && ` ${formatDay(receipt.received_on)}`} · dicatat oleh {names.get(receipt.created_by) ?? '—'}
        {receipt.late_reason && ` · tanggal penerimaan ${formatDay(receipt.document_date!)}, susulan: ${receipt.late_reason}`}
      </PageTitle>
      <div className="flex flex-wrap gap-2">
        {!receipt.order_id && <span className="tag">Tanpa PO</span>}
        {status === 'submitted' && receipt.no_document && <span className="tag tag-warn">Tanpa Dokumen</span>}
      </div>
      {receipt.cancel_reason && <p className="small rounded-md border border-line bg-surface-200 px-4 py-3">Alasan batal: {receipt.cancel_reason}</p>}

      {form ?? (
        <>
          {receipt.reason && <p className="small text-ink-muted">Alasan tanpa PO: {receipt.reason}</p>}
          <div className="overflow-x-auto rounded-md border border-line bg-surface-200">
            <table className="data-table w-full">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="text-right">Diterima</th>
                  <th className="text-right">Ditolak</th>
                  <th>Keterangan</th>
                </tr>
              </thead>
              <tbody>
                {lines.data.map(l => (
                  <tr key={l.id}>
                    <td className="font-semibold">
                      {itemName.get(l.item_id)}
                      {l.bonus && <span className="tag ml-2">Bonus</span>}
                    </td>
                    <td className="text-right tabular-nums">
                      {formatQty(l.qty)} {uomName.get(l.uom_id)}
                    </td>
                    <td className="text-right tabular-nums">{Number(l.rejected_qty) > 0 ? formatQty(l.rejected_qty) : '—'}</td>
                    <td>{[l.reject_reason, l.over_reason].filter(Boolean).join(' · ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {receipt.note && <p className="small text-ink-muted">Catatan: {receipt.note}</p>}
        </>
      )}

      <Photos
        business={id}
        receipt={receipt.id}
        folder={`${id}/${receipt.outlet_id}/gr/${receipt.id}`}
        photos={shown}
        editable={editable}
        rejected={rejected}
      />

      {((status === 'draft' && mine) || (status === 'submitted' && (mine || verify.data === true))) && (
        <CancelReceipt business={id} receipt={receipt.id} draft={status === 'draft'} />
      )}
    </div>
  )
}
