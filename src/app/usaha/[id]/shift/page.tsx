import { ChevronDown, Pencil } from 'lucide-react'
import Link from 'next/link'
import { Fragment } from 'react'
import { ActionForm } from '@/components/action-form'
import { CancelLink, Confirm } from '@/components/overlay'
import { PageTitle } from '@/components/page-title'
import { ShiftRecapButton } from '@/components/shift-recap'
import { OutletPicker, pickOutlet, type PickerOutlet } from '@/components/outlet-picker'
import { deviceNumber, formatDateTime, formatTime } from '@/lib/devices'
import { formatShortDate } from '@/lib/dashboard'
import { formatRupiah } from '@/lib/menu'
import { cashDifference, formatBusinessDate, type ShiftRow } from '@/lib/shifts'
import { requireAnyPermission } from '@/lib/supabase/access'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'
import { correctShiftCash, shiftRecap } from './actions'

interface Correction {
  id: string
  shift_id: string
  old_counted: number
  new_counted: number
  reason: string
  corrected_by: string
  corrected_at: string
}

/** Shift: hari bisnis yang sedang terbuka dan riwayat shift per outlet. Shift dibuka dan ditutup dari perangkat kasir. */
export default async function ShiftPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ outlet?: string; koreksi?: string }>
}) {
  const { id } = await params
  const search = await searchParams
  const { supabase } = await requireUser()
  const chosen = await chosenOutlet(id)
  await requireAnyPermission(supabase, id, ['run_shift', 'close_day'])
  const outlets = await supabase
    .from('outlets')
    .select('id, code, name, active, timezone')
    .eq('business_id', id)
    .order('active', { ascending: false })
    .order('code')
  if (outlets.error) throw new Error('Data tidak bisa dimuat')
  const outlet = pickOutlet(outlets.data as (PickerOutlet & { timezone: string })[], chosen)
  const heading = (
    <div>
      <PageTitle title="Shift">Hari bisnis, shift kasir, dan hitung kas per outlet. Shift dibuka dan ditutup dari perangkat kasir.</PageTitle>
    </div>
  )
  if (!outlet) {
    return (
      <div className="space-y-6">
        {heading}
        <p className="small text-ink-muted">Anda belum punya akses ke outlet mana pun.</p>
      </div>
    )
  }
  const outletId = outlet.id
  const [days, shifts, devices, canClose, canView] = await Promise.all([
    supabase
      .from('business_days')
      .select('id, business_date, opened_at, closed_at, reopened_at, late_data')
      .eq('outlet_id', outletId)
      .order('business_date', { ascending: false })
      .limit(14),
    supabase
      .from('shifts')
      .select('id, business_day_id, device_id, number, opened_at, opened_by, opening_cash, closed_at, closed_by, counted_cash, expected_cash, offline, conflict')
      .eq('outlet_id', outletId)
      .order('opened_at', { ascending: false })
      .limit(50),
    supabase.from('devices').select('id, number').eq('outlet_id', outletId),
    supabase.rpc('can_i', {
      target_business: id,
      target_permission: 'close_day',
    }),
    supabase.rpc('can_i', {
      target_business: id,
      target_permission: 'view_sales',
    }),
  ])
  if (days.error || shifts.error || devices.error) throw new Error('Data tidak bisa dimuat')

  const tz = outlet.timezone
  const all = shifts.data as ShiftRow[]
  const corrections = all.length
    ? await supabase
        .from('shift_cash_corrections')
        .select('id, shift_id, old_counted, new_counted, reason, corrected_by, corrected_at')
        .in('shift_id', all.map(s => s.id))
        .order('corrected_at')
    : { data: [], error: null }
  if (corrections.error) throw new Error('Data tidak bisa dimuat')
  const fixes = corrections.data as Correction[]
  const people = [...new Set([...all.flatMap(s => [s.opened_by, s.closed_by]), ...fixes.map(f => f.corrected_by)].filter((u): u is string => !!u))]
  const profiles = people.length ? await supabase.from('profiles').select('user_id, full_name').in('user_id', people) : { data: [] }
  const nameOf = new Map((profiles.data ?? []).map(p => [p.user_id as string, (p.full_name as string | null) ?? '—']))
  const deviceOf = new Map(devices.data.map(d => [d.id as string, d.number as number]))
  const dateOf = new Map(days.data.map(d => [d.id as string, d.business_date as string]))
  const lateDays = new Set(days.data.filter(d => d.late_data).map(d => d.id as string))

  const openDay = days.data.find(d => !d.closed_at)
  const openShift = all.find(s => !s.closed_at)
  const canSettle = canClose.data === true
  // Rekap chat butuh data penjualan shift, jadi hanya untuk yang boleh Lihat Penjualan.
  const canRecap = canView.data === true
  // Hitungan kas bisa dikoreksi selama hari bisnisnya belum di-Settlement (atau sudah dibuka ulang).
  const unsettled = new Set(days.data.filter(d => !d.closed_at || d.reopened_at).map(d => d.id as string))
  const canCorrect = (shift: ShiftRow) => canSettle && !!shift.closed_at && unsettled.has(shift.business_day_id)
  const pageHref = `/usaha/${id}/shift?outlet=${outletId}`
  const correcting = all.find(s => s.id === search.koreksi && canCorrect(s))
  const showActions = canRecap || all.some(canCorrect)
  const history = (shiftId: string) => {
    const list = fixes.filter(f => f.shift_id === shiftId)
    return list.length === 0 ? null : (
      <ul className="small space-y-1 font-sans whitespace-normal text-ink-muted" aria-label="Riwayat Koreksi Kas">
        {list.map(f => (
          <li key={f.id}>
            Dikoreksi dari <span className="font-mono">{formatRupiah(Number(f.old_counted))}</span> ke{' '}
            <span className="font-mono">{formatRupiah(Number(f.new_counted))}</span>: {f.reason} ({nameOf.get(f.corrected_by) ?? '—'},{' '}
            {formatDateTime(f.corrected_at, tz)})
          </li>
        ))}
      </ul>
    )
  }

  return (
    <div className="space-y-6">
      {heading}
      <OutletPicker outlets={outlets.data as PickerOutlet[]} current={outletId} all={chosen === null} />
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
                ? `Shift ${openShift.number} masih terbuka di perangkat ${deviceNumber(deviceOf.get(openShift.device_id) ?? 0)}. Settlement bisa setelah shift ditutup dari perangkat kasir.`
                : 'Tidak ada shift terbuka. Penjualan berikutnya tetap masuk tanggal ini sampai hari ini di-Settlement.'}
            </p>
            {canSettle && (
              <Link href={`/usaha/${id}/settlement?outlet=${outletId}&hari=${openDay.id}`} className="btn">
                Buka Settlement
              </Link>
            )}
          </>
        ) : (
          <p className="small text-ink-muted">
            Tidak ada hari bisnis terbuka. Hari baru dibuka otomatis saat kasir membuka shift pertama dari perangkat kasir.
          </p>
        )}
      </section>

      {/* HP: satu kartu per shift; Modal Awal dan Kas Dihitung di rincian. Desktop: tabel. */}
      <ul className="space-y-2 md:hidden" aria-label="Daftar Shift">
        {all.map(shift => {
          const diff = cashDifference(shift)
          const date = dateOf.get(shift.business_day_id)
          const diffText = diff === null ? '—' : diff > 0 ? `+${formatRupiah(diff)}` : diff < 0 ? `−${formatRupiah(-diff)}` : formatRupiah(0)
          return (
            <li key={shift.id}>
              <details className="group rounded-lg border border-line bg-surface-200">
                <summary className="flex cursor-pointer list-none flex-col gap-2 p-3 [&::-webkit-details-marker]:hidden">
                  <span className="flex items-start gap-2">
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">
                        {date ? formatShortDate(date) : '—'} · Shift {shift.number}
                        <span className="font-mono font-normal text-ink-muted"> · {deviceNumber(deviceOf.get(shift.device_id) ?? 0)}</span>
                      </span>
                      <span className="small block font-mono text-ink-muted">
                        {formatTime(shift.opened_at, tz)} – {shift.closed_at ? formatTime(shift.closed_at, tz) : ''}
                      </span>
                    </span>
                    {shift.closed_at ? null : <span className="tag tag-ok shrink-0">Terbuka</span>}
                    <ChevronDown className="mt-0.5 size-4 shrink-0 text-ink-muted transition-transform group-open:rotate-180" aria-hidden="true" />
                  </span>
                  <span className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="text-ink-muted">
                      Seharusnya <span className="font-mono text-ink">{shift.expected_cash === null ? '—' : formatRupiah(shift.expected_cash)}</span>
                    </span>
                    <span className="text-ink-muted">
                      Selisih <span className={`font-mono ${diff ? 'text-error' : 'text-ink'}`}>{diffText}</span>
                    </span>
                  </span>
                  {(lateDays.has(shift.business_day_id) || shift.offline || shift.conflict) && (
                    <span className="flex flex-wrap gap-1">
                      {lateDays.has(shift.business_day_id) && <span className="tag">Ada Data Susulan</span>}
                      {shift.offline && <span className="tag">Offline</span>}
                      {shift.conflict && <span className="tag border-error text-error">Bentrok</span>}
                    </span>
                  )}
                </summary>
                <dl className="small grid grid-cols-2 gap-x-3 gap-y-2 border-t border-line p-3">
                  <dt className="text-ink-muted">Modal Awal</dt>
                  <dd className="text-right font-mono">{formatRupiah(shift.opening_cash)}</dd>
                  <dt className="text-ink-muted">Kas Dihitung</dt>
                  <dd className="text-right font-mono">{shift.counted_cash === null ? '—' : formatRupiah(shift.counted_cash)}</dd>
                  <dt className="text-ink-muted">Dibuka Oleh</dt>
                  <dd className="text-right">{nameOf.get(shift.opened_by) ?? '—'}</dd>
                  {shift.closed_at && (
                    <>
                      <dt className="text-ink-muted">Ditutup Oleh</dt>
                      <dd className="text-right">{nameOf.get(shift.closed_by ?? '') ?? '—'}</dd>
                    </>
                  )}
                  {date && (
                    <>
                      <dt className="text-ink-muted">Hari Bisnis</dt>
                      <dd className="text-right">{formatBusinessDate(date)}</dd>
                    </>
                  )}
                </dl>
                {fixes.some(f => f.shift_id === shift.id) && <div className="border-t border-line p-3">{history(shift.id)}</div>}
                {canCorrect(shift) && (
                  <div className="border-t border-line p-3">
                    <Link href={`${pageHref}&koreksi=${shift.id}`} scroll={false} className="btn w-full">
                      <Pencil className="size-4" aria-hidden="true" />
                      Koreksi Hitungan Kas
                    </Link>
                  </div>
                )}
                {canRecap && shift.closed_at && (
                  <div className="border-t border-line p-3 [&>.btn]:w-full">
                    <ShiftRecapButton load={shiftRecap.bind(null, id, shift.id)} />
                  </div>
                )}
              </details>
            </li>
          )
        })}
        {all.length === 0 && (
          <li className="small rounded-lg border border-line bg-surface-200 p-4 text-center text-ink-muted">
            Belum ada shift. Shift dibuka dari perangkat kasir yang terpasang di outlet ini.
          </li>
        )}
      </ul>

      <div className="hidden rounded-md border border-line bg-surface-200 md:block">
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
              {showActions && (
                <th scope="col">
                  <span className="sr-only">Tindakan</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {all.map(shift => {
              const diff = cashDifference(shift)
              const date = dateOf.get(shift.business_day_id)
              return (
                <Fragment key={shift.id}>
                  <tr>
                    <td className="whitespace-nowrap">
                      {date ? formatBusinessDate(date) : '—'}
                      {lateDays.has(shift.business_day_id) && (
                        <span className="tag mt-1 block w-fit" title="Ada shift atau penjualan yang masuk setelah hari ini di-Settlement.">
                          Ada Data Susulan
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap">
                      <span className="font-semibold">Shift {shift.number}</span>
                      <span className="small block font-mono text-ink-muted">{deviceNumber(deviceOf.get(shift.device_id) ?? 0)}</span>
                      {(shift.offline || shift.conflict) && (
                        <span className="mt-1 flex gap-1">
                          {shift.offline && <span className="tag">Offline</span>}
                          {shift.conflict && (
                            <span className="tag border-error text-error" title="Dibuka offline saat shift lain sudah terbuka di outlet ini.">
                              Bentrok
                            </span>
                          )}
                        </span>
                      )}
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
                    {showActions && (
                      <td className="text-right whitespace-nowrap">
                        {canCorrect(shift) && (
                          <Link
                            href={`${pageHref}&koreksi=${shift.id}`}
                            scroll={false}
                            className="btn btn-ghost btn-icon tip tip-left"
                            aria-label={`Koreksi Hitungan Kas Shift ${shift.number}`}
                            data-tip="Koreksi Hitungan Kas"
                          >
                            <Pencil className="size-4" aria-hidden="true" />
                          </Link>
                        )}
                        {canRecap && shift.closed_at && <ShiftRecapButton load={shiftRecap.bind(null, id, shift.id)} icon />}
                      </td>
                    )}
                  </tr>
                  {fixes.some(f => f.shift_id === shift.id) && (
                    <tr>
                      <td colSpan={showActions ? 9 : 8}>{history(shift.id)}</td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
            {all.length === 0 && (
              <tr>
                <td colSpan={showActions ? 9 : 8} className="small py-6 text-center text-ink-muted">
                  Belum ada shift. Shift dibuka dari perangkat kasir yang terpasang di outlet ini.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {correcting && (
        <Confirm title="Koreksi Hitungan Kas" closeHref={pageHref}>
          <p className="small text-ink-muted">
            Shift {correcting.number}. Tersimpan sekarang: <span className="font-mono text-ink">{formatRupiah(correcting.counted_cash ?? 0)}</span>,
            kas seharusnya <span className="font-mono text-ink">{formatRupiah(correcting.expected_cash ?? 0)}</span>. Angka lama, alasan, dan nama Anda
            tetap tercatat.
          </p>
          <ActionForm action={correctShiftCash} submit="Simpan Koreksi" extra={<CancelLink href={pageHref} />}>
            <input type="hidden" name="business" value={id} />
            <input type="hidden" name="outlet" value={outletId} />
            <input type="hidden" name="shift" value={correcting.id} />
            <label className="block">
              Kas Dihitung yang Benar
              <input name="counted" className="field font-mono" inputMode="numeric" autoComplete="off" required />
              <span className="hint">Dalam rupiah. Isi 0 bila laci kosong.</span>
            </label>
            <label className="block">
              Alasan
              <textarea name="reason" className="field" rows={2} maxLength={280} required />
            </label>
          </ActionForm>
        </Confirm>
      )}
    </div>
  )
}
