import Link from 'next/link'
import { Children, type ReactNode } from 'react'
import { ActionForm } from '@/components/action-form'
import { OutletPicker, pickOutlet, type PickerOutlet } from '@/components/outlet-picker'
import { CancelLink, Confirm } from '@/components/overlay'
import { PageTitle } from '@/components/page-title'
import { Select } from '@/components/select'
import { deviceNumber, formatDateTime, formatTime } from '@/lib/devices'
import { todayIn } from '@/lib/dashboard'
import { formatRupiah } from '@/lib/menu'
import { paymentKindName } from '@/lib/payment-methods'
import { activeProducts } from '@/lib/products'
import { orderLabel } from '@/lib/sales-history'
import {
  costGapText,
  dayState,
  dayStateName,
  defaultDay,
  HANDOVER_BUCKET,
  handoverPath,
  isLatestSettled,
  queueStatusText,
  signed,
  type DayCostGaps,
  type SettlementPreview,
} from '@/lib/settlement'
import { formatBusinessDate } from '@/lib/shifts'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'
import { voidReasonName } from '@/lib/void'
import { reopenDay, settleDay } from './actions'
import { HandoverPhoto } from './handover-photo'

const isUuid = (v: string | undefined): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)

const stateTag = {
  open: 'tag tag-warn',
  settled: 'tag tag-ok',
  reopened: 'tag tag-warn',
} as const

/**
 * Settlement: periksa daftar syarat dan ringkasan satu hari bisnis, lalu kunci harinya.
 * Hari yang sudah di-Settlement bisa dibuka ulang oleh yang punya izin Buka Ulang Hari.
 */
export default async function SettlementPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ outlet?: string; hari?: string; aksi?: string }>
}) {
  const { id } = await params
  const search = await searchParams
  const { supabase } = await requireUser()
  const chosen = await chosenOutlet(id)
  const base = `/usaha/${id}/settlement`
  const heading = (
    <div>
      <PageTitle title="Settlement">Periksa shift, antrean perangkat kasir, dan ringkasan hari bisnis, lalu kunci harinya. Setelah Settlement, penjualan hari itu tidak bisa diubah lagi.</PageTitle>
    </div>
  )
  const note = (body: ReactNode, extra?: ReactNode) => (
    <div className="space-y-6">
      {heading}
      {extra}
      <p className="small max-w-3xl rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">{body}</p>
    </div>
  )

  const [canSettle, canReopen, outlets] = await Promise.all([
    supabase.rpc('can_i', {
      target_business: id,
      target_permission: 'close_day',
    }),
    supabase.rpc('can_i', {
      target_business: id,
      target_permission: 'reopen_day',
    }),
    supabase.from('outlets').select('id, code, name, active, timezone').eq('business_id', id).order('active', { ascending: false }).order('code'),
  ])
  // Terpisah: bila kolomnya belum ada di database, foto serah terima tidak ditampilkan.
  const photoModes = await supabase.from('outlets').select('id, handover_photo').eq('business_id', id)
  if (outlets.error) throw new Error('Data tidak bisa dimuat')
  if (canSettle.data !== true) return note('Anda tidak punya izin Settlement. Izin ini diberikan pemilik usaha di halaman Izin.')
  const outlet = pickOutlet(outlets.data as (PickerOutlet & { timezone: string })[], chosen)
  if (!outlet) return note('Anda belum punya akses ke outlet mana pun.')
  const outletId = outlet.id
  const tz = outlet.timezone
  const picker = <OutletPicker outlets={outlets.data as PickerOutlet[]} current={outletId} all={chosen === null} />

  const days = await supabase
    .from('business_days')
    .select('id, business_date, closed_at, reopened_at, reopen_reason, late_data')
    .eq('outlet_id', outletId)
    .order('business_date', { ascending: false })
    .limit(60)
  if (days.error) throw new Error('Data tidak bisa dimuat')
  const day = (isUuid(search.hari) ? days.data.find(d => d.id === search.hari) : undefined) ?? defaultDay(days.data)
  if (!day) return note('Belum ada hari bisnis di outlet ini. Hari bisnis dibuka otomatis saat kasir membuka shift pertama.', picker)

  const [preview, history, costGaps, photoRows, photoFiles, subs] = await Promise.all([
    supabase.rpc('settlement_preview', { target_day: day.id }),
    supabase
      .from('settlements')
      .select('id, version, settled_at, settled_by, cash_note, unknown_confirmed, reopened_at, reopened_by, reopen_reason')
      .eq('business_day_id', day.id)
      .order('version', { ascending: false }),
    // Hanya peringatan; bila gagal dimuat, halaman tetap tampil tanpa peringatan ini.
    supabase.rpc('day_cost_gaps', { target_day: day.id }),
    // Foto per versi; bila gagal dimuat, riwayat tampil tanpa foto.
    supabase.from('settlements').select('id, handover_photo_path').eq('business_day_id', day.id),
    supabase.storage.from(HANDOVER_BUCKET).list(`${id}/${outletId}/${day.id}`),
    supabase.from('subscriptions').select('product, active_until').eq('business_id', id),
  ])
  if (preview.error) return note(preview.error.code === 'P0001' ? preview.error.message : 'Data tidak bisa dimuat.', picker)
  if (history.error) throw new Error('Data tidak bisa dimuat')
  const p = preview.data as SettlementPreview
  const { checklist: chk, summary: sum } = p
  // HPP hanya bila Inventory aktif (keputusan 16 Desember nomor 4); tanpa Inventory cek HPP tidak tampil.
  const inventory = activeProducts(subs.data ?? [], todayIn('Asia/Jakarta')).has('purchasing_inventory')
  const costGap = inventory ? costGapText(costGaps.error ? null : (costGaps.data as DayCostGaps)) : null
  const state = dayState(day)

  // Foto serah terima: untuk versi Settlement berikutnya selama hari belum dikunci.
  const photoMode = photoModes.error ? 'off' : ((photoModes.data.find(o => o.id === outletId)?.handover_photo as string | undefined) ?? 'optional')
  const nextVersion = Math.max(0, ...history.data.map(h => h.version as number)) + 1
  const nextPhoto = handoverPath(id, outletId, day.id, nextVersion)
  const hasNextPhoto = !photoFiles.error && photoFiles.data.some(f => f.name === `${nextVersion}.jpg`)
  const photoPaths = new Map((photoRows.error ? [] : photoRows.data).map(r => [r.id as string, r.handover_photo_path as string | null]))
  const signedPaths = [...(hasNextPhoto && state !== 'settled' ? [nextPhoto] : []), ...[...photoPaths.values()].filter((v): v is string => !!v)]
  const signed_ = signedPaths.length ? await supabase.storage.from(HANDOVER_BUCKET).createSignedUrls(signedPaths, 600) : { data: [] }
  const photoUrl = new Map((signed_.data ?? []).filter(r => r.signedUrl).map(r => [r.path as string, r.signedUrl as string]))
  const photoMissing = photoMode === 'required' && !hasNextPhoto

  const people = [...new Set(history.data.flatMap(h => [h.settled_by, h.reopened_by]).filter((u): u is string => !!u))]
  const profiles = people.length ? await supabase.from('profiles').select('user_id, full_name').in('user_id', people) : { data: [] }
  const nameOf = new Map((profiles.data ?? []).map(r => [r.user_id as string, (r.full_name as string | null) ?? '—']))

  const here = `${base}?outlet=${outletId}&hari=${day.id}`
  const reopenable = canReopen.data === true && state === 'settled' && isLatestSettled(days.data, day.id)
  const hidden = (
    <>
      <input type="hidden" name="business" value={id} />
      <input type="hidden" name="outlet" value={outletId} />
      <input type="hidden" name="day" value={day.id} />
    </>
  )
  const flags = [
    sum.flags.price_mismatch > 0 && `${sum.flags.price_mismatch} struk dengan harga berbeda dari daftar menu`,
    sum.flags.approval_issue > 0 && `${sum.flags.approval_issue} persetujuan PIN yang perlu diperiksa`,
    sum.flags.conflict_shifts > 0 && `${sum.flags.conflict_shifts} shift bentrok (dibuka offline bersamaan)`,
    sum.flags.late_voids > 0 && `${sum.flags.late_voids} void yang masuk setelah Settlement`,
    chk.failed > 0 && `${chk.failed} kiriman tablet ditolak server dan perlu tindakan di tablet`,
    costGap && `${costGap} Laba dan jurnal HPP hari ini belum lengkap`,
  ].filter((f): f is string => !!f)

  return (
    <div className="space-y-6">
      {heading}
      {picker}
      <form method="get" action={base} className="flex max-w-md items-end gap-2">
        <input type="hidden" name="outlet" value={outletId} />
        <div className="flex-1">
          <Select
            label="Hari Bisnis"
            name="hari"
            defaultValue={day.id}
            options={days.data.map(d => ({
              value: d.id as string,
              label: formatBusinessDate(d.business_date as string),
              hint: dayStateName[dayState(d)],
            }))}
          />
        </div>
        <button className="btn">Tampilkan</button>
      </form>

      <section className="card space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="heading">{formatBusinessDate(p.business_date)}</h2>
          <span className={stateTag[state]}>{dayStateName[state]}</span>
          {p.late_data && (
            <span className="tag" title="Ada shift atau penjualan yang masuk setelah hari ini di-Settlement.">
              Ada Data Susulan
            </span>
          )}
        </div>
        {state === 'reopened' && day.reopen_reason && (
          <p className="small text-ink-muted">Dibuka ulang: {day.reopen_reason}. Void dari back office boleh sampai hari ini di-Settlement lagi.</p>
        )}
        {state === 'settled' ? (
          <p className="small text-ink-muted">Hari ini sudah dikunci. Penjualan dan void tidak bisa diubah.</p>
        ) : chk.blocked ? (
          <p className="small text-error">Belum bisa Settlement. Bereskan dulu yang ditandai di Daftar Syarat.</p>
        ) : (
          <p className="small text-ink-muted">Semua syarat terpenuhi. Periksa ringkasan di bawah, lalu Settlement.</p>
        )}
        <div className="flex flex-wrap gap-2">
          {state !== 'settled' && !chk.blocked && !photoMissing && (
            <Link href={`${here}&aksi=settlement`} scroll={false} replace className="btn btn-primary">
              Settlement
            </Link>
          )}
          {state !== 'settled' && !chk.blocked && photoMissing && (
            <button type="button" className="btn btn-primary" disabled>
              Settlement
            </button>
          )}
          {reopenable && (
            <Link href={`${here}&aksi=buka-ulang`} scroll={false} replace className="btn">
              Buka Ulang Hari
            </Link>
          )}
        </div>
      </section>

      {state !== 'settled' && photoMode !== 'off' && (
        <section className="card space-y-3">
          <h2 className="heading">Foto Serah Terima Uang</h2>
          <p className="small text-ink-muted">Satu foto uang yang diserahkan PIC untuk Settlement versi {nextVersion}. Foto diperkecil di perangkat sebelum diunggah.</p>
          <HandoverPhoto path={nextPhoto} url={photoUrl.get(nextPhoto) ?? null} required={photoMode === 'required'} />
        </section>
      )}

      {state !== 'settled' && (
        <section className="card space-y-4">
          <h2 className="heading">Daftar Syarat</h2>
          <Check ok={chk.open_shifts.length === 0} title="Semua Shift Ditutup">
            {chk.open_shifts.length === 0
              ? 'Tidak ada shift terbuka.'
              : chk.open_shifts.map(s => `Shift ${s.number} di ${deviceNumber(s.device_number)}`).join(', ') + ' masih terbuka. Tutup dari perangkat kasir.'}
          </Check>
          <Check ok={(chk.open_tables ?? []).length === 0} title="Semua Meja Dibayar">
            {(chk.open_tables ?? []).length === 0
              ? 'Tidak ada meja terbuka.'
              : `Meja ${chk.open_tables!.map(t => t.table_name).join(', ')} masih terbuka. Selesaikan pembayarannya di perangkat kasir.`}
          </Check>
          {chk.seated_tables && chk.seated_tables.length > 0 && (
            <Check ok={false} warn title="Meja Masih Terisi">
              {[
                chk.seated_tables.some(t => t.status === 'occupied') &&
                  `Meja ${chk.seated_tables.filter(t => t.status === 'occupied').map(t => t.table_name).join(', ')} masih terisi.`,
                chk.seated_tables.some(t => t.status === 'cleaning') &&
                  `Meja ${chk.seated_tables.filter(t => t.status === 'cleaning').map(t => t.table_name).join(', ')} perlu dibersihkan.`,
              ]
                .filter(Boolean)
                .join(' ')}{' '}
              Tidak menghalangi Settlement; status meja tetap terbawa ke hari berikutnya.
            </Check>
          )}
          <Check
            ok={chk.devices.every(d => d.status === 'ok')}
            warn={!chk.devices.some(d => d.status === 'pending')}
            title="Antrean Perangkat Terkirim"
          >
            {chk.devices.length === 0 ? (
              'Tidak ada perangkat yang mencatat di hari ini.'
            ) : (
              <ul className="mt-1 space-y-1">
                {chk.devices.map(d => (
                  <li key={d.device_id} className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-mono font-semibold">{deviceNumber(d.number)}</span>
                    {d.name && <span>{d.name}</span>}
                    <span className={d.status === 'pending' ? 'text-error' : d.status === 'unknown' ? 'text-ink' : 'text-ink-muted'}>
                      · {queueStatusText(d)}
                    </span>
                    {d.reported_at && <span className="text-ink-muted">· lapor {formatDateTime(d.reported_at, tz)}</span>}
                  </li>
                ))}
              </ul>
            )}
            {chk.needs_confirm && (
              <p className="mt-2">
                Perangkat yang belum melapor mungkin masih menyimpan penjualan. Nyalakan dan sambungkan ke internet, atau centang konfirmasi saat
                Settlement.
              </p>
            )}
          </Check>
          {inventory && (
            <Check ok={!costGap} warn title="Semua Menu Punya HPP">
              {costGap
                ? `${costGap} Tidak menghalangi Settlement, tapi laba dan jurnal HPP hari ini belum lengkap. Lengkapi BoM atau harga awal bahannya sebelum Settlement agar HPP hari ini ikut terhitung.`
                : 'Semua menu yang terjual punya BoM dan harga bahan; HPP dihitung saat Settlement.'}
            </Check>
          )}
          <Check ok={chk.differences.length === 0} warn title="Kas Sesuai">
            {chk.differences.length === 0
              ? 'Tidak ada selisih kas.'
              : `${chk.differences.map(d => `Shift ${d.number} ${signed(d.difference, formatRupiah)}`).join(', ')}. Catatan selisih wajib diisi saat Settlement.`}
          </Check>
        </section>
      )}

      <section className="space-y-4">
        <h2 className="heading">Ringkasan{state !== 'settled' ? ' Sementara' : ''}</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Struk" value={String(sum.receipts)} sub={sum.receipts_voided ? `${sum.receipts_voided} di-void` : undefined} />
          <Stat label="Penjualan Bersih" value={formatRupiah(sum.net)} sub={sum.discount ? `diskon ${formatRupiah(sum.discount)}` : undefined} />
          <Stat label="Total Tagihan" value={formatRupiah(sum.total)} sub={`layanan ${formatRupiah(sum.service)} · pajak ${formatRupiah(sum.tax)}`} />
          <Stat label="Diterima" value={formatRupiah(sum.received)} />
          <Stat label="Dikembalikan" value={formatRupiah(sum.refunded)} />
          <Stat label="Selisih Kas" value={signed(sum.cash_difference, formatRupiah)} alert={sum.cash_difference !== 0} />
        </div>
        {sum.sales_collect && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Stat label="Gross Sales" value={formatRupiah(sum.sales_collect.gross_sales)} />
            <Stat label="MDR Perkiraan" value={formatRupiah(sum.sales_collect.mdr_estimate)} />
            <Stat label="Sales Collect" value={formatRupiah(sum.sales_collect.sales_collect)} sub="Sementara, sampai MDR sebenarnya dicatat" />
            <Stat label="Revenue" value={formatRupiah(sum.sales_collect.revenue)} sub="Sales Collect tanpa pajak dan service" />
            <Stat label="Transaksi" value={String(sum.sales_collect.transactions)} />
            <Stat label="Pax" value={String(sum.sales_collect.pax)} sub={sum.sales_collect.pax_transactions < sum.sales_collect.transactions ? `dari ${sum.sales_collect.pax_transactions} transaksi` : undefined} />
          </div>
        )}

        {flags.length > 0 && (
          <div className="rounded-md border border-line bg-surface-200 px-4 py-3">
            <h3 className="font-semibold">Perlu Diperiksa</h3>
            <ul className="small mt-1 list-disc space-y-0.5 pl-5 text-ink-muted">
              {flags.map(f => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-2">
          <Table title="Per Metode Bayar" head={['Metode', 'Diterima', 'Dikembalikan', 'Bersih']} empty="Belum ada pembayaran.">
            {sum.by_method.map(m => (
              <tr key={m.method_id}>
                <td>
                  {m.name}
                  {m.name !== paymentKindName[m.kind] && <span className="small block text-ink-muted">{paymentKindName[m.kind]}</span>}
                </td>
                <td className="text-right font-mono">{formatRupiah(m.received)}</td>
                <td className="text-right font-mono">{m.refunded ? formatRupiah(m.refunded) : '—'}</td>
                <td className="text-right font-mono font-semibold">{formatRupiah(m.net)}</td>
              </tr>
            ))}
          </Table>
          <Table title="Per Jenis Pesanan" head={['Jenis', 'Struk', 'Total']} empty="Belum ada struk.">
            {sum.by_order_type.map(t => (
              <tr key={`${t.order_type}-${t.channel_id ?? ''}`}>
                <td>
                  {orderLabel({
                    order_type: t.order_type,
                    channel_name: t.channel_name,
                  })}
                </td>
                <td className="text-right font-mono">{t.receipts}</td>
                <td className="text-right font-mono">{formatRupiah(t.total)}</td>
              </tr>
            ))}
          </Table>
        </div>

        <Table
          title="Shift dan Kas"
          head={['Shift', 'Dibuka', 'Ditutup', 'Modal Awal', 'Kas Seharusnya', 'Kas Dihitung', 'Selisih']}
          empty="Belum ada shift."
          left={3}
        >
          {sum.shifts.map(s => (
            <tr key={s.shift_id}>
              <td className="whitespace-nowrap">
                <span className="font-semibold">Shift {s.number}</span>
                <span className="small block font-mono text-ink-muted">{deviceNumber(s.device_number)}</span>
                {s.conflict && <span className="tag mt-1 border-error text-error">Bentrok</span>}
              </td>
              <td>
                <span className="font-mono">{formatTime(s.opened_at, tz)}</span>
                <span className="small block text-ink-muted">{s.opened_by ?? '—'}</span>
              </td>
              <td>
                {s.closed_at ? (
                  <>
                    <span className="font-mono">{formatTime(s.closed_at, tz)}</span>
                    <span className="small block text-ink-muted">{s.closed_by ?? '—'}</span>
                  </>
                ) : (
                  <span className="tag tag-warn">Terbuka</span>
                )}
              </td>
              <td className="text-right font-mono">{formatRupiah(s.opening_cash)}</td>
              <td className="text-right font-mono">{s.expected_cash === null ? '—' : formatRupiah(s.expected_cash)}</td>
              <td className="text-right font-mono">{s.counted_cash === null ? '—' : formatRupiah(s.counted_cash)}</td>
              <td className={`text-right font-mono ${s.difference ? 'text-error' : ''}`}>
                {s.difference === null ? '—' : signed(s.difference, formatRupiah)}
              </td>
            </tr>
          ))}
        </Table>

        <div className="grid gap-4 lg:grid-cols-2">
          <Table title="Void" head={['Alasan', 'Jumlah']} empty="Tidak ada void.">
            {sum.voids.by_reason.map(v => (
              <tr key={v.reason}>
                <td>{voidReasonName[v.reason] ?? v.reason}</td>
                <td className="text-right font-mono">{v.count}</td>
              </tr>
            ))}
            {sum.voids.count > 0 && (
              <tr>
                <td className="small text-ink-muted">
                  {sum.voids.full} penuh · {sum.voids.partial} sebagian · uang kembali {formatRupiah(sum.voids.refund)}
                </td>
                <td className="text-right font-mono font-semibold">{sum.voids.count}</td>
              </tr>
            )}
          </Table>
          <Table title="Compliment" head={['', 'Nilai']} empty="Tidak ada compliment.">
            {sum.compliments.lines > 0 && (
              <>
                <tr>
                  <td>Nilai jual ({sum.compliments.lines} item)</td>
                  <td className="text-right font-mono">{formatRupiah(sum.compliments.value)}</td>
                </tr>
                {inventory && (
                  <tr>
                    <td>
                      Biaya bahan
                      {sum.compliments.without_cost > 0 && (
                        <span className="small block text-ink-muted">{sum.compliments.without_cost} item belum punya biaya bahan</span>
                      )}
                    </td>
                    <td className="text-right font-mono">{formatRupiah(sum.compliments.cost)}</td>
                  </tr>
                )}
              </>
            )}
          </Table>
        </div>
      </section>

      {history.data.length > 0 && (
        <section className="card space-y-3">
          <h2 className="heading">Riwayat Settlement</h2>
          <ol className="space-y-3">
            {history.data.map(h => (
              <li key={h.id} className="small border-l-2 border-line pl-3">
                <p>
                  <span className="font-semibold">Versi {h.version}</span>
                  <span className="text-ink-muted">
                    {' '}
                    · {formatDateTime(h.settled_at, tz)} oleh {nameOf.get(h.settled_by ?? '') ?? '—'}
                  </span>
                </p>
                {h.cash_note && <p className="text-ink-muted">Catatan selisih: {h.cash_note}</p>}
                {photoUrl.get(photoPaths.get(h.id) ?? '') && (
                  <a href={photoUrl.get(photoPaths.get(h.id) ?? '')} target="_blank" rel="noreferrer" className="font-semibold text-brand underline">
                    Lihat Foto Serah Terima
                  </a>
                )}
                {h.unknown_confirmed && <p className="text-ink-muted">Dikonfirmasi walau ada perangkat yang belum melapor.</p>}
                {h.reopened_at && (
                  <p className="text-ink-muted">
                    Dibuka ulang {formatDateTime(h.reopened_at, tz)} oleh {nameOf.get(h.reopened_by ?? '') ?? '—'}: {h.reopen_reason}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      {search.aksi === 'settlement' && state !== 'settled' && !chk.blocked && (
        <Confirm title={`Settlement ${formatBusinessDate(p.business_date)}?`} closeHref={here}>
          <p className="text-ink-muted">
            Penjualan dan void hari ini akan dikunci. Total diterima {formatRupiah(sum.received)}, selisih kas{' '}
            {signed(sum.cash_difference, formatRupiah)}.
          </p>
          <ActionForm action={settleDay} submit="Settlement" extra={<CancelLink href={here} />}>
            {hidden}
            {chk.needs_note && (
              <label className="block">
                Catatan Selisih Kas
                <textarea className="field h-20 py-2" name="note" maxLength={280} required autoFocus />
                <span className="hint">Jelaskan penyebab selisih, misalnya kembalian salah atau uang dipakai belanja.</span>
              </label>
            )}
            {chk.needs_confirm && (
              <label className="flex cursor-pointer items-start gap-3">
                <input type="checkbox" name="confirm" className="check mt-0.5" required />
                <span>Saya sudah memastikan perangkat yang belum melapor tidak menyimpan penjualan yang belum terkirim.</span>
              </label>
            )}
          </ActionForm>
        </Confirm>
      )}

      {search.aksi === 'buka-ulang' && reopenable && (
        <Confirm title={`Buka ulang ${formatBusinessDate(p.business_date)}?`} closeHref={here}>
          <p className="text-ink-muted">
            Void dari back office boleh lagi sampai hari ini di-Settlement ulang. Settlement berikutnya menjadi versi baru, versi lama tetap
            tersimpan.
          </p>
          <ActionForm action={reopenDay} submit="Buka Ulang Hari" variant="danger" extra={<CancelLink href={here} />}>
            {hidden}
            <label className="block">
              Alasan
              <textarea className="field h-20 py-2" name="reason" maxLength={280} required autoFocus />
            </label>
          </ActionForm>
        </Confirm>
      )}
    </div>
  )
}

function Check({ ok, warn = false, title, children }: { ok: boolean; warn?: boolean; title: string; children: ReactNode }) {
  const look = ok ? 'tag tag-ok' : warn ? 'tag tag-warn' : 'tag border-error text-error'
  return (
    <div className="flex gap-3">
      <span className={`${look} w-24 shrink-0 justify-center`}>{ok ? 'Beres' : warn ? 'Perhatikan' : 'Menghalangi'}</span>
      <div className="small min-w-0">
        <p className="font-semibold text-ink">{title}</p>
        <div className="text-ink-muted">{children}</div>
      </div>
    </div>
  )
}

function Stat({ label, value, sub, alert = false }: { label: string; value: string; sub?: string; alert?: boolean }) {
  return (
    <div className="rounded-md border border-line bg-surface-200 px-3 py-2">
      <p className="small text-ink-muted">{label}</p>
      <p className={`font-mono text-lg font-semibold ${alert ? 'text-error' : ''}`}>{value}</p>
      {sub && <p className="small text-ink-muted">{sub}</p>}
    </div>
  )
}

/** `left`: jumlah kolom awal yang rata kiri; sisanya angka, rata kanan. */
function Table({ title, head, empty, left = 1, children }: { title: string; head: string[]; empty: string; left?: number; children: ReactNode }) {
  const rows = Children.toArray(children)
  return (
    <div className="space-y-2">
      <h3 className="font-semibold">{title}</h3>
      <div className="rounded-md border border-line bg-surface-200">
        <table className="data-table">
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={`${h}-${i}`} scope="col" className={i >= left ? 'text-right' : undefined}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length > 0 ? (
              children
            ) : (
              <tr>
                <td colSpan={head.length} className="small py-4 text-center text-ink-muted">
                  {empty}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
