import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import type { DirectReportRow } from '@/lib/direct'
import { rupiah } from '@/lib/purchasing'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'

/** Laporan Pengecualian Pembelian per bulan, outlet, dan staf (butir 63). Hanya pemilik. */
export default async function DirectReportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ bulan?: string }> }) {
  const { id } = await params
  const { bulan } = await searchParams
  const { supabase } = await requireUser()
  await requireInventory(supabase, id)
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(bulan ?? '') ? bulan! : new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }).slice(0, 7)
  const found = await supabase.rpc('direct_purchase_report', { target_business: id, month: `${month}-01` })
  if (found.error?.code === '42501') notFound()
  if (found.error) throw new Error('Data tidak bisa dimuat')
  const rows = found.data as DirectReportRow[]

  return (
    <div className="space-y-6">
      <Link href={`/usaha/${id}/pembelian/terima-bayar`} className="small inline-flex items-center gap-1 font-semibold text-brand">
        <ArrowLeft className="size-4" />
        Terima dan Bayar
      </Link>
      <PageTitle title="Laporan Pengecualian Pembelian">Pembelian yang sudah dibayar di atas batas, per outlet dan per staf.</PageTitle>
      <form className="flex flex-wrap items-end gap-3">
        <label className="block">
          Bulan
          <input className="field" type="month" name="bulan" defaultValue={month} />
        </label>
        <button type="submit" className="btn">
          Tampilkan
        </button>
      </form>
      {rows.length === 0 ? (
        <p className="small text-ink-muted">Tidak ada pembelian di atas batas pada bulan ini.</p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-line bg-surface-200">
          <table className="w-full text-left">
            <thead className="small text-ink-muted">
              <tr>
                {['Outlet', 'Staf', 'Jumlah', 'Nilai', 'Disetujui', 'Ditolak', 'Nilai Ditolak', 'Menunggu'].map(h => (
                  <th key={h} className="px-4 py-2 font-semibold whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map(r => (
                <tr key={`${r.outlet}-${r.by}`}>
                  <td className="px-4 py-2">{r.outlet}</td>
                  <td className="px-4 py-2">{r.by ?? '-'}</td>
                  <td className="px-4 py-2 font-mono">{r.count}</td>
                  <td className="px-4 py-2 font-mono whitespace-nowrap">{rupiah(r.total)}</td>
                  <td className="px-4 py-2 font-mono">{r.approved}</td>
                  <td className="px-4 py-2 font-mono">{r.rejected}</td>
                  <td className="px-4 py-2 font-mono whitespace-nowrap">{rupiah(r.rejected_total)}</td>
                  <td className="px-4 py-2 font-mono">{r.pending}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
