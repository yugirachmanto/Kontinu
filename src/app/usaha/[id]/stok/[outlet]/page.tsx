import { ArrowLeft, ClipboardCheck, PackagePlus } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { formatRupiah } from '@/lib/menu'
import { formatQty, type StockItem } from '@/lib/stock'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'

/** Stok satu outlet: jumlah per item, nilai (harga awal), dan tanda stok negatif. */
export default async function OutletStockPage({ params }: { params: Promise<{ id: string; outlet: string }> }) {
  const { id, outlet } = await params
  const { supabase } = await requireUser()
  await requireInventory(supabase, id)
  const [info, overview, stockPerm] = await Promise.all([
    supabase.from('outlets').select('id, name').eq('business_id', id).eq('id', outlet).maybeSingle(),
    supabase.rpc('stock_overview', { target_outlet: outlet }),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_stock' }),
  ])
  if (!info.data) notFound()
  if (overview.error) {
    return (
      <div className="space-y-6">
        <PageTitle title="Stok">Anda tidak punya izin melihat stok outlet ini, atau Inventory tidak aktif.</PageTitle>
      </div>
    )
  }
  const data = overview.data as { opening_done: boolean; items: StockItem[] }
  const canEdit = stockPerm.data === true
  const negative = data.items.filter(i => i.negative).length
  const total = data.items.reduce((sum, i) => sum + (i.value ?? 0), 0)
  const hasValue = data.items.some(i => i.value !== null)
  const base = `/usaha/${id}/stok/${outlet}`

  return (
    <div className="space-y-6">
      <Link href={`/usaha/${id}/stok`} className="small inline-flex items-center gap-1 font-semibold text-brand">
        <ArrowLeft className="size-4" />
        Stok dan Opname
      </Link>
      <PageTitle title={`Stok ${info.data.name}`}>
        Stok bertambah dari stok masuk dan berkurang saat Settlement sesuai BoM. Opname mencocokkan stok dengan hitungan di rak.
      </PageTitle>
      <div className="flex flex-wrap gap-2">
        {canEdit && (
          <Link href={`${base}/masuk`} className="btn">
            <PackagePlus className="size-4" />
            Stok Masuk
          </Link>
        )}
        <Link href={`${base}/opname`} className="btn">
          <ClipboardCheck className="size-4" />
          {data.opening_done ? 'Opname' : 'Stock Awal'}
        </Link>
      </div>
      {!data.opening_done && (
        <p className="small rounded-md border border-line bg-surface-200 p-3 text-ink-muted">
          Stok awal outlet ini belum dihitung. Opname pertama yang disetujui menjadi Stock Awal; sampai saat itu stok hanya mengikuti stok masuk dan
          pemakaian.
        </p>
      )}
      {negative > 0 && (
        <p role="status" className="small rounded-md border border-amber/40 bg-amber/10 p-3">
          {negative} item stoknya negatif: pemakaian lebih besar dari stok yang tercatat. Catat stok masuk yang terlewat, atau lakukan opname.
        </p>
      )}
      {data.items.length === 0 ? (
        <p className="small text-ink-muted">Belum ada item yang distok di outlet ini. Item yang langsung dibebankan tidak distok.</p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="data-table w-full">
            <thead>
              <tr>
                <th>Kode</th>
                <th>Item</th>
                <th className="text-right">Stok</th>
                <th>Satuan</th>
                {hasValue && <th className="text-right">Nilai</th>}
              </tr>
            </thead>
            <tbody>
              {data.items.map(i => (
                <tr key={i.id}>
                  <td>{i.code}</td>
                  <td>
                    {i.name}
                    {i.negative && <span className="tag tag-warn ml-2">Negatif</span>}
                  </td>
                  <td className={`text-right tabular-nums ${i.negative ? 'text-error' : ''}`}>{formatQty(i.qty)}</td>
                  <td>{i.uom}</td>
                  {hasValue && <td className="text-right tabular-nums">{i.value === null ? '—' : formatRupiah(i.value)}</td>}
                </tr>
              ))}
            </tbody>
            {hasValue && (
              <tfoot>
                <tr>
                  <td colSpan={4} className="text-right font-semibold">
                    Total Nilai Stok
                  </td>
                  <td className="text-right font-semibold tabular-nums">{formatRupiah(total)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
      {hasValue && <p className="hint text-ink-muted">Nilai memakai harga awal item. Item tanpa harga awal tampil —.</p>}
    </div>
  )
}
