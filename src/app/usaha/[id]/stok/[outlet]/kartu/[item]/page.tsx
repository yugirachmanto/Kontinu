import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { rupiah } from '@/lib/purchasing'
import { movementLabel } from '@/lib/receiving'
import { formatBusinessDate } from '@/lib/shifts'
import { formatCountTime, formatQty } from '@/lib/stock'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'

interface Row {
  date: string
  /** Jam kejadian. */
  at: string
  kind: string
  qty: number
  note: string | null
  ref_id: string | null
  balance: number
  unit_cost: number | null
  average: number | null
  source: string | null
  /** Diisi untuk revalue dari biaya tambahan: GR-nya. */
  extra_receipt_id: string | null
}

/** Kartu stok satu item di satu outlet: masuk, keluar, saldo, dan harga rata-rata. */
export default async function StockCardPage({ params }: { params: Promise<{ id: string; outlet: string; item: string }> }) {
  const { id, outlet, item } = await params
  const { supabase } = await requireUser()
  await requireInventory(supabase, id)
  const [info, found, card] = await Promise.all([
    supabase.from('outlets').select('name, timezone').eq('business_id', id).eq('id', outlet).maybeSingle(),
    supabase.from('items').select('code, name, stock_uom_id').eq('business_id', id).eq('id', item).maybeSingle(),
    supabase.rpc('stock_card', { target_outlet: outlet, target_item: item }),
  ])
  if (!info.data || !found.data || card.error) notFound()
  const rows = card.data as Row[]
  const zone = info.data.timezone as string
  const uom = (await supabase.from('uoms').select('name').eq('id', found.data.stock_uom_id).maybeSingle()).data?.name ?? ''
  const costs = rows.some(r => r.average !== null)
  const source = (r: Row) => {
    if (['receipt', 'receipt_void', 'receipt_late', 'late_correction'].includes(r.kind)) return `/usaha/${id}/pembelian/penerimaan/${r.ref_id}`
    if (r.extra_receipt_id) return `/usaha/${id}/pembelian/penerimaan/${r.extra_receipt_id}`
    if (r.kind === 'revalue') return `/usaha/${id}/pembelian/invoice/${r.ref_id}`
    return null
  }

  return (
    <div className="space-y-6">
      <Link href={`/usaha/${id}/stok/${outlet}`} className="small inline-flex items-center gap-1 font-semibold text-brand">
        <ArrowLeft className="size-4" />
        Stok {info.data.name}
      </Link>
      <PageTitle title={`Kartu Stok ${found.data.name}`}>
        {found.data.code} · {info.data.name} · dalam {uom}. Terbaru di atas.
      </PageTitle>
      {rows.length === 0 ? (
        <p className="small text-ink-muted">Belum ada pergerakan stok.</p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="data-table w-full">
            <thead>
              <tr>
                <th className="max-sm:hidden">Tanggal</th>
                <th>Keterangan</th>
                <th className="text-right max-sm:hidden">Masuk</th>
                <th className="text-right max-sm:hidden">Keluar</th>
                <th className="text-right">Saldo</th>
                {costs && <th className="text-right max-sm:hidden">Harga Rata-rata</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const href = source(r)
                return (
                  <tr key={i}>
                    <td className="max-sm:hidden">
                      {formatBusinessDate(r.date)}
                      {r.kind !== 'usage' && r.kind !== 'waste' && <span className="small block text-ink-muted">Kejadian {formatCountTime(r.at, zone)}</span>}
                    </td>
                    <td>
                      <span className="small block text-ink-muted sm:hidden">
                        {formatBusinessDate(r.date)}
                        {r.kind !== 'usage' && r.kind !== 'waste' && ` · kejadian ${formatCountTime(r.at, zone)}`}
                      </span>
                      {r.extra_receipt_id ? 'Biaya Tambahan' : (movementLabel[r.kind] ?? r.kind)}
                      {href && r.source && (
                        <Link href={href} className="ml-2 font-mono font-semibold text-brand">
                          {r.source}
                        </Link>
                      )}
                      {r.note && <span className="small block text-ink-muted">{r.note}</span>}
                    </td>
                    <td className="text-right tabular-nums max-sm:hidden">{r.qty > 0 ? formatQty(r.qty) : ''}</td>
                    <td className="text-right tabular-nums max-sm:hidden">{r.qty < 0 ? formatQty(-r.qty) : ''}</td>
                    <td className={`text-right tabular-nums ${r.balance < 0 ? 'text-error' : ''}`}>{formatQty(r.balance)}
                      {r.qty !== 0 && (
                        <span className="small block whitespace-nowrap text-ink-muted sm:hidden">
                          {r.qty > 0 ? '+' : ''}
                          {formatQty(r.qty)}
                        </span>
                      )}
                      {costs && r.average !== null && <span className="small block whitespace-nowrap text-ink-muted sm:hidden">{rupiah(r.average)}</span>}
                    </td>
                    {costs && <td className="text-right tabular-nums max-sm:hidden">{r.average === null ? '—' : rupiah(r.average)}</td>}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
