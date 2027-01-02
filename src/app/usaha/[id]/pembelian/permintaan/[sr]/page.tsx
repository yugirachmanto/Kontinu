import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { PastDateIcon } from '@/components/past-date-icon'
import { businessDateAt } from '@/lib/outbox'
import { formatDay, requestStatusLabel, type RequestStatus } from '@/lib/purchasing'
import { formatQty } from '@/lib/stock'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'
import { itemChoices, memberNames } from '../../data'
import { RequestForm } from '../request-form'
import { RequestActions } from './actions-panel'

export default async function RequestPage({ params }: { params: Promise<{ id: string; sr: string }> }) {
  const { id, sr } = await params
  const { supabase, user } = await requireUser()
  await requireInventory(supabase, id)
  const request = await supabase
    .from('store_requests')
    .select('id, number, outlet_id, status, need_date, note, reason, created_by, decided_by, created_at')
    .eq('business_id', id)
    .eq('id', sr)
    .maybeSingle()
  if (!request.data) notFound()
  const r = request.data
  const [lines, outlet, approve, create, purchasing, names] = await Promise.all([
    supabase.from('store_request_lines').select('id, item_id, uom_id, qty, note').eq('request_id', r.id).order('position'),
    supabase.from('outlets').select('name, timezone, day_cutoff_minutes').eq('id', r.outlet_id).maybeSingle(),
    supabase.rpc('can_i', { target_business: id, target_permission: 'approve_request' }),
    supabase.rpc('can_i', { target_business: id, target_permission: 'create_request' }),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_purchasing' }),
    memberNames(supabase, [r.created_by, r.decided_by]),
  ])
  if (lines.error) throw new Error('Data tidak bisa dimuat')
  const items = await itemChoices(supabase, id, r.outlet_id)
  const status = r.status as RequestStatus
  const mine = r.created_by === user.id && create.data === true
  const editable = status === 'draft' && mine
  const back = (
    <Link href={`/usaha/${id}/pembelian/permintaan`} className="small inline-flex items-center gap-1 font-semibold text-brand">
      <ArrowLeft className="size-4" />
      Store Request
    </Link>
  )
  const dayOf = (at: Date) => businessDateAt(at, outlet.data?.timezone ?? 'Asia/Jakarta', outlet.data?.day_cutoff_minutes ?? 0)
  const itemName = new Map(items.map(i => [i.id, i.label]))
  const uomName = new Map(items.flatMap(i => i.uoms.map(u => [u.value, u.label] as const)))

  return (
    <div className="space-y-6">
      {back}
      <PageTitle title={r.number}>
        {outlet.data?.name} · {requestStatusLabel[status]} · dibuat oleh {names.get(r.created_by) ?? '—'}
        {r.decided_by && ` · diputuskan oleh ${names.get(r.decided_by) ?? '—'}`}
        {r.need_date && ` · dibutuhkan ${formatDay(r.need_date)}`}
        {r.need_date && r.need_date < dayOf(new Date(r.created_at)) && (
          <>
            {' '}
            <PastDateIcon label="Tanggal sudah lewat saat diminta" />
          </>
        )}
      </PageTitle>
      {r.reason && <p className="small rounded-md border border-line bg-surface-200 px-4 py-3">Alasan: {r.reason}</p>}

      {editable ? (
        <RequestForm
          business={id}
          outlet={r.outlet_id}
          request={r.id}
          items={items}
          today={dayOf(new Date())}
          initial={{
            rows: lines.data.map(l => ({ item: l.item_id, uom: l.uom_id, qty: String(Number(l.qty)).replace('.', ','), note: l.note ?? '' })),
            needDate: r.need_date ?? '',
            note: r.note ?? '',
          }}
        />
      ) : (
        <>
          <div className="rounded-md border border-line bg-surface-200">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Item</th>
                  <th scope="col" className="text-right">
                    Jumlah
                  </th>
                  <th scope="col">Keterangan</th>
                </tr>
              </thead>
              <tbody>
                {lines.data.map(l => (
                  <tr key={l.id}>
                    <td className="font-semibold">{itemName.get(l.item_id) ?? 'Item nonaktif'}</td>
                    <td className="text-right font-mono">
                      {formatQty(l.qty)} {uomName.get(l.uom_id)}
                    </td>
                    <td className="small text-ink-muted">{l.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {r.note && <p className="small text-ink-muted">Catatan: {r.note}</p>}
        </>
      )}

      <RequestActions
        business={id}
        request={r.id}
        approve={status === 'submitted' && approve.data === true}
        cancel={mine && (status === 'draft' || status === 'submitted')}
        close={status === 'approved' && purchasing.data === true}
      />
    </div>
  )
}
