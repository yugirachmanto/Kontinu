import { Ban, KeyRound, Pencil, Plus, Star, Trash2 } from 'lucide-react'
import { headers } from 'next/headers'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { ActionForm } from '@/components/action-form'
import { AutoRefresh } from '@/components/auto-refresh'
import { CancelLink, Confirm, Drawer } from '@/components/overlay'
import {
  deviceNumber,
  deviceStatus,
  deviceStatusName,
  formatDateTime,
  formatPairCode,
  formatTime,
  type DeviceRow,
  type DeviceStatus,
} from '@/lib/devices'
import { requireAnyPermission } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'
import { addDevice, deleteDevice, renameDevice, renewPairCode, revokeDevice, setPrimaryDevice } from './actions'

type Search = { panel?: string; kode?: string; ubah?: string; utama?: string; cabut?: string; hapus?: string }

const statusTag: Record<DeviceStatus, string> = {
  paired: 'tag tag-ok',
  waiting: 'tag tag-warn',
  expired: 'tag',
  revoked: 'tag',
}

export default async function DevicesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; outletId: string }>
  searchParams: Promise<Search>
}) {
  const { id, outletId } = await params
  const search = await searchParams
  const { supabase } = await requireUser()
  await requireAnyPermission(supabase, id, ['manage_devices'], `/usaha/${id}/outlet/${outletId}`)
  const [outlet, devices, codes, canManage] = await Promise.all([
    supabase.from('outlets').select('name, timezone').eq('id', outletId).single(),
    supabase
      .from('devices')
      .select('id, number, name, is_primary, paired_at, revoked_at')
      .eq('outlet_id', outletId)
      .order('number'),
    // Kosong bagi yang tidak berizin; database yang menyaring.
    supabase.from('device_pair_codes').select('device_id, code, expires_at').eq('outlet_id', outletId),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_devices' }),
  ])
  // Outlet sudah diperiksa di layout tab.
  if (outlet.error || devices.error || codes.error) throw new Error('Data tidak bisa dimuat')

  // Hanya untuk tampilan; database yang menolak bila tidak berizin.
  const editable = canManage.data === true
  const timeZone = outlet.data.timezone
  const base = `/usaha/${id}/outlet/${outletId}/perangkat`
  const now = new Date()
  const all = devices.data as DeviceRow[]
  const codeOf = (deviceId: string) => codes.data.find(c => c.device_id === deviceId)
  const statusOf = (d: DeviceRow) => deviceStatus(d, codeOf(d.id)?.expires_at ?? null, now)
  const paired = all.filter(d => statusOf(d) === 'paired')
  const primary = all.find(d => d.is_primary)

  const find = (deviceId?: string) => (editable ? all.find(d => d.id === deviceId) : undefined)
  const showing = find(search.kode)
  const renaming = find(search.ubah)
  const promoting = find(search.utama)
  const revoking = find(search.cabut)
  const deleting = find(search.hapus)

  const host = (await headers()).get('host') ?? 'kontinu'
  const pairUrl = `${host.startsWith('localhost') ? 'http' : 'https'}://${host}/pasang`

  const hidden = (device?: DeviceRow) => (
    <>
      <input type="hidden" name="business" value={id} />
      <input type="hidden" name="outlet" value={outletId} />
      {device && <input type="hidden" name="device" value={device.id} />}
    </>
  )
  const label = (d: DeviceRow) => `${deviceNumber(d.number)} ${d.name}`

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <p className="small flex-1 text-ink-muted">
          {paired.length} perangkat terpasang
          {primary ? ` · Kasir utama ${label(primary)}` : ''}
        </p>
        {editable && (
          <Link href={`${base}?panel=tambah`} scroll={false} className="btn btn-primary">
            <Plus className="size-4" />
            Tambah Perangkat
          </Link>
        )}
      </div>

      {!editable && (
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Anda hanya bisa melihat. Izin kelola perangkat diberikan pemilik usaha.
        </p>
      )}

      {paired.length > 0 && !primary && (
        <p className="small rounded-md border border-amber bg-surface-200 px-4 py-3">
          Outlet ini belum punya kasir utama. Pesanan dari HP pelayan dan tiket dapur diarahkan ke kasir utama.
        </p>
      )}

      {all.length === 0 ? (
        <div className="card text-center">
          <p className="font-semibold">Belum Ada Perangkat</p>
          <p className="small mt-1 text-ink-muted">
            Tambahkan tablet kasir outlet ini. Anda akan mendapat kode untuk diketik di tablet tersebut.
          </p>
        </div>
      ) : (
        <div className="rounded-md border border-line bg-surface-200">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Perangkat</th>
                <th scope="col">Status</th>
                <th scope="col">Dipasang</th>
                {editable && (
                  <th scope="col" className="w-px">
                    <span className="sr-only">Aksi</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {all.map(device => {
                const status = statusOf(device)
                return (
                  <tr key={device.id} className={status === 'revoked' ? 'text-ink-muted' : ''}>
                    <td>
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="tag font-mono">{deviceNumber(device.number)}</span>
                        <span className="font-semibold">{device.name}</span>
                        {device.is_primary && <span className="tag tag-ok">Kasir Utama</span>}
                      </span>
                    </td>
                    <td>
                      <span className={statusTag[status]}>{deviceStatusName[status]}</span>
                    </td>
                    <td className="whitespace-nowrap">
                      {device.revoked_at
                        ? `Dicabut ${formatDateTime(device.revoked_at, timeZone)}`
                        : device.paired_at
                          ? formatDateTime(device.paired_at, timeZone)
                          : '—'}
                    </td>
                    {editable && (
                      <td className="text-right whitespace-nowrap">
                        {status === 'paired' && !device.is_primary && (
                          <Link
                            href={`${base}?utama=${device.id}`}
                            scroll={false}
                            className="btn btn-ghost btn-icon tip tip-left"
                            aria-label={`Jadikan ${label(device)} kasir utama`}
                            data-tip="Jadikan Kasir Utama"
                          >
                            <Star className="size-4" />
                          </Link>
                        )}
                        {(status === 'waiting' || status === 'expired') && (
                          <Link
                            href={`${base}?kode=${device.id}`}
                            scroll={false}
                            className="btn btn-ghost btn-icon tip tip-left"
                            aria-label={`Kode pasang ${label(device)}`}
                            data-tip="Kode Pasang"
                          >
                            <KeyRound className="size-4" />
                          </Link>
                        )}
                        {status !== 'revoked' && (
                          <Link
                            href={`${base}?ubah=${device.id}`}
                            scroll={false}
                            className="btn btn-ghost btn-icon tip tip-left"
                            aria-label={`Ganti nama ${label(device)}`}
                            data-tip="Ganti Nama"
                          >
                            <Pencil className="size-4" />
                          </Link>
                        )}
                        {status === 'paired' && (
                          <Link
                            href={`${base}?cabut=${device.id}`}
                            scroll={false}
                            className="btn btn-ghost btn-icon tip tip-left text-error"
                            aria-label={`Cabut ${label(device)}`}
                            data-tip="Cabut Perangkat"
                          >
                            <Ban className="size-4" />
                          </Link>
                        )}
                        {(status === 'waiting' || status === 'expired') && (
                          <Link
                            href={`${base}?hapus=${device.id}`}
                            scroll={false}
                            className="btn btn-ghost btn-icon tip tip-left text-error"
                            aria-label={`Hapus ${label(device)}`}
                            data-tip="Hapus Perangkat"
                          >
                            <Trash2 className="size-4" />
                          </Link>
                        )}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {editable && search.panel === 'tambah' && (
        <Drawer title="Tambah Perangkat" closeHref={base}>
          <ActionForm action={addDevice} submit="Tambah dan Buat Kode" extra={<CancelLink href={base} />}>
            {hidden()}
            <label className="block">
              Nama Perangkat
              <input className="field" name="name" maxLength={40} autoFocus placeholder={`Kasir ${all.length + 1}`} />
              <span className="hint">Boleh dikosongkan. Contoh: Kasir Depan, Tablet Bar.</span>
            </label>
            <p className="small text-ink-muted">
              Setelah ditambahkan, Anda mendapat kode 6 karakter yang berlaku 15 menit untuk dipasang di tablet kasir.
            </p>
          </ActionForm>
        </Drawer>
      )}

      {showing && (
        <Drawer title={`Pasang ${label(showing)}`} closeHref={base}>
          <PairPanel device={showing} status={statusOf(showing)} code={codeOf(showing.id)} pairUrl={pairUrl} timeZone={timeZone}>
            {hidden(showing)}
          </PairPanel>
        </Drawer>
      )}

      {renaming && (
        <Drawer title={`Ganti Nama ${deviceNumber(renaming.number)}`} closeHref={base}>
          <ActionForm action={renameDevice} submit="Simpan Perubahan" extra={<CancelLink href={base} />}>
            {hidden(renaming)}
            <label className="block">
              Nama Perangkat
              <input className="field" name="name" defaultValue={renaming.name} maxLength={40} autoFocus required />
            </label>
          </ActionForm>
        </Drawer>
      )}

      {promoting && (
        <Confirm title={`Jadikan ${label(promoting)} Kasir Utama?`} closeHref={base}>
          <p className="text-ink-muted">
            Pesanan dari HP pelayan dan tiket dapur akan diarahkan ke perangkat ini
            {primary ? `, menggantikan ${label(primary)}` : ''}.
          </p>
          <ActionForm action={setPrimaryDevice} submit="Jadikan Kasir Utama" extra={<CancelLink href={base} />}>
            {hidden(promoting)}
          </ActionForm>
        </Confirm>
      )}

      {revoking && (
        <Confirm title={`Cabut ${label(revoking)}?`} closeHref={base}>
          <p className="text-ink-muted">
            Tablet ini tidak bisa lagi dipakai sebagai kasir {outlet.data.name}. Pastikan semua penjualan di tablet itu
            sudah terkirim sebelum mencabut. Perangkat tetap tercatat untuk riwayat struk; nomornya tidak dipakai ulang.
          </p>
          {revoking.is_primary && <p className="small">Outlet ini tidak punya kasir utama sampai Anda memilih yang baru.</p>}
          <ActionForm action={revokeDevice} submit={`Cabut ${deviceNumber(revoking.number)}`} variant="danger-solid" extra={<CancelLink href={base} />}>
            {hidden(revoking)}
          </ActionForm>
        </Confirm>
      )}

      {deleting && (
        <Confirm title={`Hapus ${label(deleting)}?`} closeHref={base}>
          <p className="text-ink-muted">Perangkat ini belum pernah dipasang. Kodenya ikut tidak berlaku.</p>
          <ActionForm action={deleteDevice} submit={`Hapus ${deviceNumber(deleting.number)}`} variant="danger-solid" extra={<CancelLink href={base} />}>
            {hidden(deleting)}
          </ActionForm>
        </Confirm>
      )}
    </div>
  )
}

function PairPanel({
  device,
  status,
  code,
  pairUrl,
  timeZone,
  children,
}: {
  device: DeviceRow
  status: DeviceStatus
  code?: { code: string; expires_at: string }
  pairUrl: string
  timeZone: string
  children: ReactNode
}) {
  if (status === 'paired') {
    return (
      <div className="space-y-2">
        <p className="tag tag-ok">Terpasang</p>
        <p>
          {deviceNumber(device.number)} {device.name} sudah terpasang
          {device.is_primary ? ' dan menjadi kasir utama outlet ini' : ''}.
        </p>
      </div>
    )
  }
  if (status === 'revoked') return <p>Perangkat ini sudah dicabut.</p>

  return (
    <div className="space-y-6">
      {status === 'waiting' && code ? (
        <>
          {/* Berubah sendiri menjadi "Terpasang" begitu tablet memakai kodenya. */}
          <AutoRefresh seconds={5} />
          <div className="rounded-md border border-line bg-surface-100 px-4 py-6 text-center">
            <p className="caps text-ink-muted">Kode Pasang</p>
            <p className="mt-2 font-mono text-4xl font-bold tracking-widest">{formatPairCode(code.code)}</p>
            <p className="small mt-2 text-ink-muted">Berlaku sampai pukul {formatTime(code.expires_at, timeZone)}</p>
          </div>
          <ol className="list-decimal space-y-2 pl-5">
            <li>
              Di tablet kasir, buka <span className="font-mono">{pairUrl}</span>
            </li>
            <li>Masuk dengan akun yang punya akses ke outlet ini.</li>
            <li>Ketik kode di atas, lalu tekan Pasang.</li>
          </ol>
        </>
      ) : (
        <p className="rounded-md border border-line bg-surface-100 px-4 py-3">
          Kode sudah kedaluwarsa. Buat kode baru, lalu ketik di tablet dalam 15 menit.
        </p>
      )}
      <ActionForm action={renewPairCode} submit="Buat Kode Baru" variant={status === 'waiting' ? 'secondary' : 'primary'}>
        {children}
      </ActionForm>
    </div>
  )
}
