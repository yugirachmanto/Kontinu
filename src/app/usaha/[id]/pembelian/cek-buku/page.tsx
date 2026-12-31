import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { formatDay, rupiah } from '@/lib/purchasing'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'

interface Check {
  outlet_id: string
  outlet: string
  book: number
  stock: number
}

const monthName = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' })

/** Persediaan di buku dibanding stok, dan jurnal susulan per bulan (tahap P2c-1). */
export default async function BookCheckPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase } = await requireUser()
  await requireInventory(supabase, id)
  const [check, journals, units, outlets] = await Promise.all([
    supabase.rpc('inventory_check', { target_business: id }),
    supabase
      .from('journals')
      .select('id, journal_date, document_date, memo, journal_lines(unit_id)')
      .eq('business_id', id)
      .not('document_date', 'is', null)
      .order('journal_date', { ascending: false })
      .limit(500),
    supabase.from('ledger_units').select('id, outlet_id').eq('business_id', id),
    supabase.from('outlets').select('id, name').eq('business_id', id),
  ])
  // Fungsinya sendiri menolak yang bukan pemegang Kelola Accounting.
  if (check.error) notFound()
  if (journals.error || units.error || outlets.error) throw new Error('Data tidak bisa dimuat')
  const late = journals.data.filter(j => j.document_date!.slice(0, 7) < j.journal_date.slice(0, 7))
  const outletName = new Map(outlets.data.map(o => [o.id, o.name as string]))
  const unitName = new Map(units.data.map(u => [u.id, u.outlet_id ? (outletName.get(u.outlet_id) ?? '?') : 'Pusat']))
  const groups = [...new Set(late.map(j => `${j.journal_date.slice(0, 7)}|${unitName.get(j.journal_lines[0]?.unit_id) ?? '?'}`))]

  return (
    <div className="space-y-6">
      <PageTitle title="Cek Buku Pembelian">Persediaan menurut jurnal dibanding jumlah stok dikali harga rata-rata.</PageTitle>
      <div className="overflow-x-auto rounded-md border border-line bg-surface-200">
        <table className="data-table w-full">
          <thead>
            <tr>
              <th>Outlet</th>
              <th className="text-right">Menurut Jurnal</th>
              <th className="text-right">Menurut Stok</th>
              <th className="text-right">Selisih</th>
            </tr>
          </thead>
          <tbody>
            {(check.data as Check[]).map(c => (
              <tr key={c.outlet_id}>
                <td className="font-semibold">{c.outlet}</td>
                <td className="text-right font-mono">{rupiah(c.book)}</td>
                <td className="text-right font-mono">{rupiah(c.stock)}</td>
                <td className="text-right font-mono">{rupiah(Math.round((c.book - c.stock) * 100) / 100)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small text-ink-muted">
        Stock Awal, opname, dan pemakaian yang draf jurnalnya belum diposting tidak ada di jurnal, jadi selisih dari sana wajar.
      </p>
      <section className="space-y-3">
        <h2 className="heading">Jurnal Susulan</h2>
        {groups.length === 0 ? (
          <p className="small text-ink-muted">Belum ada jurnal susulan.</p>
        ) : (
          groups.map(group => {
            const [month, unit] = group.split('|') as [string, string]
            return (
              <div key={group} className="space-y-1">
                <h3 className="font-semibold">
                  {unit}, Diposting {monthName(`${month}-01`)}
                </h3>
                <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
                  {late
                    .filter(j => j.journal_date.startsWith(month) && (unitName.get(j.journal_lines[0]?.unit_id) ?? '?') === unit)
                    .map(j => (
                      <li key={j.id} className="px-4 py-3">
                        <span className="block">{j.memo}</span>
                        <span className="small text-ink-muted">
                          Tanggal dokumen {formatDay(j.document_date!)} · diposting {formatDay(j.journal_date)}
                        </span>
                      </li>
                    ))}
                </ul>
              </div>
            )
          })
        )}
      </section>
    </div>
  )
}
