import { ChevronRight, Plus } from 'lucide-react'
import Link from 'next/link'
import { PageTitle } from '@/components/page-title'
import { PastDateIcon } from '@/components/past-date-icon'
import { businessDateAt } from '@/lib/outbox'
import { formatDay, requestStatusLabel, type RequestStatus } from '@/lib/purchasing'
import { requireInventory } from '@/lib/supabase/inventory'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'
import { PurchaseFlow } from '../flow'

/** Daftar Store Request (tahap P1), mengikuti outlet yang dipilih di header. */
export default async function RequestsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase } = await requireUser()
  await requireInventory(supabase, id)
  const chosen = await chosenOutlet(id)
  let query = supabase
    .from('store_requests')
    .select('id, number, outlet_id, status, need_date, created_at')
    .eq('business_id', id)
    .order('created_at', { ascending: false })
    .limit(100)
  if (chosen) query = query.eq('outlet_id', chosen)
  const [requests, outlets, can] = await Promise.all([
    query,
    supabase.from('outlets').select('id, name, timezone, day_cutoff_minutes').eq('business_id', id),
    supabase.rpc('can_i', { target_business: id, target_permission: 'create_request' }),
  ])
  if (requests.error || outlets.error) throw new Error('Data tidak bisa dimuat')
  const outletName = new Map(outlets.data.map(o => [o.id, o.name]))
  const outletById = new Map(outlets.data.map(o => [o.id, o]))
  // Tanggal mundur: tanggal dibutuhkan lebih awal daripada hari permintaan dibuat.
  const past = (r: { outlet_id: string; need_date: string | null; created_at: string }) => {
    const o = outletById.get(r.outlet_id)
    return r.need_date !== null && r.need_date < businessDateAt(new Date(r.created_at), o?.timezone ?? 'Asia/Jakarta', o?.day_cutoff_minutes ?? 0)
  }
  const base = `/usaha/${id}/pembelian/permintaan`

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex-1">
          <PageTitle title="Store Request">Permintaan barang dari outlet. Yang sudah disetujui masuk antrean Purchase Order.</PageTitle>
        </div>
        {can.data === true && (
          <Link href={`${base}/baru`} className="btn btn-primary">
            <Plus className="size-4" />
            Buat Store Request
          </Link>
        )}
      </div>
      <PurchaseFlow business={id} current="permintaan" />
      {requests.data.length === 0 ? (
        <p className="small text-ink-muted">Belum ada Store Request.</p>
      ) : (
        <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
          {requests.data.map(r => (
            <li key={r.id}>
              <Link href={`${base}/${r.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-100 focus-visible:bg-surface-100">
                <span className="min-w-0 flex-1">
                  <span className="block font-mono font-semibold">{r.number}</span>
                  <span className="small text-ink-muted">
                    {outletName.get(r.outlet_id)}
                    {r.need_date && ` · dibutuhkan ${formatDay(r.need_date)}`}
                    {past(r) && (
                      <>
                        {' '}
                        <PastDateIcon label="Tanggal sudah lewat saat diminta" focusable={false} />
                      </>
                    )}
                  </span>
                </span>
                <span className={`tag ${r.status === 'submitted' ? 'tag-warn' : r.status === 'approved' ? 'tag-ok' : ''}`}>
                  {requestStatusLabel[r.status as RequestStatus]}
                </span>
                <ChevronRight className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
