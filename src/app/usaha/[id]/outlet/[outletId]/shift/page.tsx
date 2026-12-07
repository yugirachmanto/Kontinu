import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { CancelLink, Confirm } from '@/components/overlay'
import { deviceNumber, formatDateTime, formatTime } from '@/lib/devices'
import { formatRupiah } from '@/lib/menu'
import { cashDifference, formatBusinessDate, type ShiftRow } from '@/lib/shifts'
import { requireUser } from '@/lib/supabase/server'
import { closeBusinessDay } from './actions'

/** Tab Shift: hari bisnis yang sedang terbuka dan riwayat shift. Shift dibuka dan ditutup dari perangkat kasir. */
export default async function OutletShiftPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; outletId: string }>
  searchParams: Promise<{ tutup?: string }>
}) {
  const { id, outletId } = await params
  const search = await searchParams
  const { supabase } = await requireUser()
  const [outlet, days, shifts, devices, canClose] = await Promise.all([
    supabase.from('outlets').select('timezone').eq('id', outletId).maybeSingle(),
    supabase
      .from('business_days')
      .select('id, business_date, opened_at, closed_at')
      .eq('outlet_id', outletId)
      .order('business_date', { ascending: false })
      .limit(14),
    supabase
      .from('shifts')
      .select('id, business_day_id, device_id, number, opened_at, opened_by, opening_cash, closed_at, closed_by, counted_cash, expected_cash')
      .eq('outlet_id', outletId)
      .order('opened_at', { ascending: false })
      .limit(50),
    supabase.from('devices').select('id, number').eq('outlet_id', outletId),
    supabase.rpc('can_i', { target_business: id, target_permission: 'close_day' }),
  ])
  if (outlet.error || !outlet.data || days.error || shifts.error || devices.error) throw new Error('Data tidak bisa dimuat')

  const tz = outlet.data.timezone
  const all = shifts.data as ShiftRow[]
  const people = [...new Set(all.flatMap(s => [s.opened_by, s.closed_by]).filter((u): u is string => !!u))]
  const profiles = people.length ? await supabase.from('profiles').select('user_id, full_name').in('user_id', people) : { data: [] }
  const nameOf = new Map((profiles.data ?? []).map(p => [p.user_id as string, (p.full_name as string | null) ?? '—']))
  const deviceOf = new Map(devices.data.map(d => [d.id as string, d.number as number]))
  const dateOf = new Map(days.data.map(d => [d.id as string, d.business_date as string]))

  const openDay = days.data.find(d => !d.closed_at)
  const openShift = all.find(s => !s.closed_at)
  const editable = canClose.data === true
  const base = `/usaha/${id}/outlet/${outletId}/shift`

  return (
    <div className="space-y-6">
      <section className="card max-w-3xl space-y-3">
        <h2 className="heading">Hari Bisnis</h2>
        {openDay ? (
          <>
            <p>
              <span className="font-semibold">{formatBusinessDate(openDay.business_date)}</span>
              <span className="text-ink-muted"> · dibuka {formatDateTime(openDay.opened_at, tz)}</span>
            </p>
            <p className="small text-ink-muted">
              {openShift
                ? `Shift ${openShift.number} masih terbuka di perangkat ${deviceNumber(deviceOf.get(openShift.device_id) ?? 0)}. Hari bisa ditutup setelah shift ditutup dari perangkat kasir.`
                : 'Tidak ada shift terbuka. Penjualan berikutnya tetap masuk tanggal ini sampai hari ditutup.'}
            </p>
            {editable && !openShift && (
              <Link href={`${base}?tutup=1`} scroll={false} className="btn">
                Tutup Hari
              </Link>
            )}
          </>
        ) : (
          <p className="small text-ink-muted">
            Tidak ada hari bisnis terbuka. Hari baru dibuka otomatis saat kasir membuka shift pertama dari perangkat kasir.
          </p>
        )}
      </section>

      <div className="rounded-md border border-line bg-surface-200">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Hari Bisnis</th>
              <th scope="col">Shift</th>
              <th scope="col">Dibuka</th>
              <th scope="col">Ditutup</th>
              <th scope="col" className="text-right">Modal Awal</th>
              <th scope="col" className="text-right">Kas Seharusnya</th>
              <th scope="col" className="text-right">Kas Dihitung</th>
              <th scope="col" className="text-right">Selisih</th>
            </tr>
          </thead>
          <tbody>
            {all.map(shift => {
              const diff = cashDifference(shift)
              const date = dateOf.get(shift.business_day_id)
              return (
                <tr key={shift.id}>
                  <td className="whitespace-nowrap">{date ? formatBusinessDate(date) : '—'}</td>
                  <td className="whitespace-nowrap">
                    <span className="font-semibold">Shift {shift.number}</span>
                    <span className="small block font-mono text-ink-muted">{deviceNumber(deviceOf.get(shift.device_id) ?? 0)}</span>
                  </td>
                  <td>
                    <span className="font-mono">{formatTime(shift.opened_at, tz)}</span>
                    <span className="small block text-ink-muted">{nameOf.get(shift.opened_by) ?? '—'}</span>
                  </td>
                  <td>
                    {shift.closed_at ? (
                      <>
                        <span className="font-mono">{formatTime(shift.closed_at, tz)}</span>
                        <span className="small block text-ink-muted">{nameOf.get(shift.closed_by ?? '') ?? '—'}</span>
                      </>
                    ) : (
                      <span className="tag tag-ok">Terbuka</span>
                    )}
                  </td>
                  <td className="text-right font-mono">{formatRupiah(shift.opening_cash)}</td>
                  <td className="text-right font-mono">{shift.expected_cash === null ? '—' : formatRupiah(shift.expected_cash)}</td>
                  <td className="text-right font-mono">{shift.counted_cash === null ? '—' : formatRupiah(shift.counted_cash)}</td>
                  <td className={`text-right font-mono ${diff ? 'text-error' : ''}`}>
                    {diff === null ? '—' : diff > 0 ? `+${formatRupiah(diff)}` : diff < 0 ? `−${formatRupiah(-diff)}` : formatRupiah(0)}
                  </td>
                </tr>
              )
            })}
            {all.length === 0 && (
              <tr>
                <td colSpan={8} className="small py-6 text-center text-ink-muted">
                  Belum ada shift. Shift dibuka dari perangkat kasir yang terpasang di outlet ini.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {editable && openDay && !openShift && search.tutup === '1' && (
        <Confirm title={`Tutup hari ${formatBusinessDate(openDay.business_date)}?`} closeHref={base}>
          <p className="text-ink-muted">
            Shift berikutnya akan membuka hari bisnis baru. Hari yang sudah ditutup tidak bisa dibuka lagi. Laporan Settlement
            menyusul.
          </p>
          <ActionForm action={closeBusinessDay} submit="Tutup Hari" extra={<CancelLink href={base} />}>
            <input type="hidden" name="business" value={id} />
            <input type="hidden" name="outlet" value={outletId} />
          </ActionForm>
        </Confirm>
      )}
    </div>
  )
}
