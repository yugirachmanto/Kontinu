import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { PageTitle } from '@/components/page-title'
import { businessToday } from '@/lib/bom'
import { formatBusinessDate } from '@/lib/shifts'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'
import { RecalcForm } from './recalc-form'

/** Hitung Ulang HPP (tahap I3a): isi HPP penjualan lama setelah harga dan BoM tersedia. Hanya pemilik. */
export default async function RecalcPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, user } = await requireUser()
  await requireInventory(supabase, id)
  const [me, outlets, earliest, history] = await Promise.all([
    supabase.from('memberships').select('role, active').eq('business_id', id).eq('user_id', user.id).maybeSingle(),
    supabase.from('outlets').select('id, name, timezone, day_cutoff_minutes').eq('business_id', id).eq('active', true).order('code'),
    supabase.rpc('cost_earliest', { target_business: id }),
    supabase
      .from('cost_recalcs')
      .select('id, from_date, to_date, overwrite, lines_changed, cost_before, cost_after, run_at')
      .eq('business_id', id)
      .order('run_at', { ascending: false })
      .limit(10),
  ])
  const back = (
    <Link href={`/usaha/${id}/inventory/onboarding`} className="small inline-flex items-center gap-1 font-semibold text-brand">
      <ArrowLeft className="size-4" />
      Onboarding Inventory
    </Link>
  )
  if (!(me.data?.active && me.data.role === 'owner')) {
    return (
      <div className="space-y-6">
        {back}
        <PageTitle title="Hitung Ulang HPP">Hanya pemilik usaha yang bisa menghitung ulang HPP penjualan yang sudah di-Settlement.</PageTitle>
      </div>
    )
  }
  const list = outlets.data ?? []
  const today = businessToday(list)
  const floor = (earliest.data as string | null) ?? today

  return (
    <div className="space-y-6">
      {back}
      <PageTitle title="Hitung Ulang HPP">
        Penjualan yang sudah di-Settlement sebelum harga dan BoM siap bisa diisi HPP-nya di sini. Lihat dulu hasilnya sebelum diterapkan.
      </PageTitle>
      <RecalcForm business={id} outlets={list.map(o => ({ id: o.id, name: o.name }))} today={today} earliest={floor} defaultFrom={floor} />
      {(history.data ?? []).length > 0 && (
        <section className="space-y-2">
          <h2 className="heading">Riwayat Hitung Ulang</h2>
          <div className="overflow-x-auto rounded-md border border-line">
            <table className="data-table w-full">
              <thead>
                <tr>
                  <th>Dijalankan</th>
                  <th>Rentang</th>
                  <th>Mode</th>
                  <th className="text-right">Baris</th>
                  <th className="text-right">HPP Sebelum</th>
                  <th className="text-right">HPP Sesudah</th>
                </tr>
              </thead>
              <tbody>
                {(history.data ?? []).map(h => (
                  <tr key={h.id}>
                    <td>{new Date(h.run_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' })}</td>
                    <td>
                      {formatBusinessDate(h.from_date)} – {formatBusinessDate(h.to_date)}
                    </td>
                    <td>{h.overwrite ? 'Timpa Semua' : 'Isi yang Kosong'}</td>
                    <td className="text-right tabular-nums">{h.lines_changed}</td>
                    <td className="text-right tabular-nums">{Number(h.cost_before).toLocaleString('id-ID')}</td>
                    <td className="text-right tabular-nums">{Number(h.cost_after).toLocaleString('id-ID')}</td>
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
