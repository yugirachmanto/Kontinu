import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { formatBusinessDate } from '@/lib/shifts'
import { amountText } from '@/lib/receiving'
import { countStatusLabel, countUnits, formatCountTime, formatQty, type CountStatus, type StockItem } from '@/lib/stock'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'
import { CountForm } from './count-form'
import { DecidePanel } from './decide-panel'

interface Count {
  id: string
  status: CountStatus
  count_date: string
  is_opening: boolean
  note: string | null
  reject_reason: string | null
  created_by: string
  created_at: string
}

/**
 * Opname satu outlet (tahap I3b). Penghitung mengisi hasil hitung tanpa melihat stok sistem, lalu
 * mengajukannya; orang lain dengan izin Setujui Opname yang memutuskan. Opname pertama menjadi Stock Awal.
 */
export default async function CountPage({ params }: { params: Promise<{ id: string; outlet: string }> }) {
  const { id, outlet } = await params
  const { supabase, user } = await requireUser()
  await requireInventory(supabase, id)
  const [info, overview, canCount, canApprove, counts] = await Promise.all([
    supabase.from('outlets').select('id, name, timezone').eq('business_id', id).eq('id', outlet).maybeSingle(),
    supabase.rpc('stock_overview', { target_outlet: outlet }),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_stock' }),
    supabase.rpc('can_i', { target_business: id, target_permission: 'approve_count' }),
    supabase
      .from('stock_counts')
      .select('id, status, count_date, is_opening, note, reject_reason, created_by, created_at')
      .eq('business_id', id)
      .eq('outlet_id', outlet)
      .order('created_at', { ascending: false })
      .limit(15),
  ])
  if (!info.data) notFound()
  const back = (
    <Link href={`/usaha/${id}/stok/${outlet}`} className="small inline-flex items-center gap-1 font-semibold text-brand">
      <ArrowLeft className="size-4" />
      Stok {info.data.name}
    </Link>
  )
  if (overview.error || counts.error) {
    return (
      <div className="space-y-6">
        {back}
        <PageTitle title="Opname">Anda tidak punya izin melihat stok outlet ini, atau Inventory tidak aktif.</PageTitle>
      </div>
    )
  }
  const data = overview.data as { opening_done: boolean; price_allowed: boolean; items: StockItem[] }
  const list = (counts.data ?? []) as Count[]
  const open = list.find(c => c.status === 'draft' || c.status === 'submitted') ?? null
  const mine = open?.created_by === user.id
  const lines = open ? ((await supabase.from('stock_count_lines').select('item_id, counted_qty, unit_price, counted_at').eq('count_id', open.id)).data ?? []) : []
  const zone = info.data.timezone as string
  // Stok sistem pada jam hitung, hanya untuk yang memutuskan.
  const preview = open?.status === 'submitted' && !mine && canApprove.data === true ? await supabase.rpc('stock_count_preview', { target_count: open.id }) : null
  const system = new Map(((preview?.data ?? []) as { item_id: string; system: number }[]).map(r => [r.item_id, Number(r.system)]))
  const selling = ((await supabase.from('shifts').select('id').eq('outlet_id', outlet).is('closed_at', null).limit(1)).data?.length ?? 0) > 0
  // Satuan beli untuk membantu menghitung (karung, dus); stok tetap disimpan dalam satuan stok.
  const [purchaseUnits, uoms] = await Promise.all([
    supabase.from('item_purchase_uoms').select('item_id, uom_id, factor, valid_from').eq('business_id', id).order('valid_from', { ascending: false }),
    supabase.from('uoms').select('id, name').eq('business_id', id),
  ])
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date())
  const unitsOf = countUnits(purchaseUnits.data ?? [], new Map((uoms.data ?? []).map(u => [u.id, u.name])), today)
  const title = data.opening_done ? 'Opname' : 'Stock Awal'

  return (
    <div className="space-y-6">
      {back}
      <PageTitle title={`${title} ${info.data.name}`}>
        {data.opening_done
          ? 'Hitung stok di rak, ajukan, lalu minta orang lain yang berizin menyetujuinya. Selisih dengan stok sistem pada jam hitung dicatat sebagai penyesuaian.'
          : 'Opname pertama outlet ini menjadi Stock Awal: hasil hitungnya menjadi stok mula-mula. Ajukan, lalu minta orang lain yang berizin menyetujuinya.'}
      </PageTitle>

      {selling && (
        <p role="status" className="small rounded-md border border-amber/40 bg-amber/10 p-3">
          Outlet sedang buka. Opname tetap bisa dilakukan; isi jumlah tepat saat menghitung, karena selisih dihitung menurut jam hitung.
        </p>
      )}

      {open?.status === 'submitted' ? (
        <section className="space-y-4 rounded-md border border-line bg-surface-200 p-4">
          <h2 className="heading">Menunggu Persetujuan</h2>
          <p className="small text-ink-muted">
            Dihitung {formatBusinessDate(open.count_date)} oleh {mine ? 'Anda' : 'anggota lain'}.{open.note ? ` Catatan: ${open.note}` : ''}
          </p>
          <div className="overflow-x-auto rounded-md border border-line">
            <table className="data-table w-full">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="text-right">Hitung</th>
                  <th>Jam Hitung</th>
                  {!mine && canApprove.data === true && <th className="text-right">Stok pada Jam Hitung</th>}
                  {!mine && canApprove.data === true && <th className="text-right">Selisih</th>}
                  <th>Satuan</th>
                </tr>
              </thead>
              <tbody>
                {lines.map(l => {
                  const item = data.items.find(i => i.id === l.item_id)
                  const stock = system.get(l.item_id) ?? 0
                  const diff = Number(l.counted_qty) - stock
                  return (
                    <tr key={l.item_id}>
                      <td>{item ? `${item.code} · ${item.name}` : l.item_id}</td>
                      <td className="text-right tabular-nums">{formatQty(l.counted_qty)}</td>
                      <td>{l.counted_at ? formatCountTime(l.counted_at, zone) : ''}</td>
                      {!mine && canApprove.data === true && <td className="text-right tabular-nums">{formatQty(stock)}</td>}
                      {!mine && canApprove.data === true && (
                        <td className={`text-right tabular-nums ${diff < 0 ? 'text-error' : ''}`}>
                          {diff > 0 ? '+' : ''}
                          {formatQty(diff)}
                        </td>
                      )}
                      <td>{item?.uom ?? ''}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <DecidePanel business={id} outlet={outlet} count={open.id} mine={mine} canApprove={canApprove.data === true} opening={!data.opening_done} />
        </section>
      ) : canCount.data === true ? (
        <CountForm
          business={id}
          outlet={outlet}
          count={open?.id ?? null}
          opening={!data.opening_done}
          items={data.items.map(i => ({ id: i.id, label: `${i.code} · ${i.name}`, uom: i.uom, units: unitsOf.get(i.id) ?? [] }))}
          initial={Object.fromEntries(lines.map(l => [l.item_id, amountText(l.counted_qty)]))}
          note={open?.note ?? ''}
          resumable={Boolean(open && !mine)}
          priced={data.price_allowed}
          countedAt={Object.fromEntries(lines.filter(l => l.counted_at).map(l => [l.item_id, formatCountTime(l.counted_at, zone)]))}
          initialPrices={Object.fromEntries(lines.filter(l => l.unit_price !== null).map(l => [l.item_id, amountText(l.unit_price)]))}
        />
      ) : (
        <p className="small text-ink-muted">Anda tidak punya izin Kelola Stok, jadi tidak bisa menghitung stok. Riwayat opname tetap bisa dilihat.</p>
      )}
      {open?.status === 'draft' && !mine && canApprove.data === true && (
        <section className="space-y-3 rounded-md border border-line bg-surface-200 p-4">
          <h2 className="heading">Draf Anggota Lain</h2>
          <DecidePanel business={id} outlet={outlet} count={open.id} mine={false} canApprove opening={!data.opening_done} draft />
        </section>
      )}

      {list.filter(c => c.id !== open?.id).length > 0 && (
        <section className="space-y-2">
          <h2 className="heading">Riwayat</h2>
          <div className="overflow-x-auto rounded-md border border-line">
            <table className="data-table w-full">
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Jenis</th>
                  <th>Status</th>
                  <th>Keterangan</th>
                </tr>
              </thead>
              <tbody>
                {list
                  .filter(c => c.id !== open?.id)
                  .map(c => (
                    <tr key={c.id}>
                      <td>{formatBusinessDate(c.count_date)}</td>
                      <td>{c.is_opening ? 'Stock Awal' : 'Opname'}</td>
                      <td>
                        <span className={`tag ${c.status === 'approved' ? 'tag-ok' : c.status === 'rejected' ? 'tag-warn' : ''}`}>
                          {countStatusLabel[c.status]}
                        </span>
                      </td>
                      <td>{c.reject_reason ?? c.note ?? ''}</td>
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
