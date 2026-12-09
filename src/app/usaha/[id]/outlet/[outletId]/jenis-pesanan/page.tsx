import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { ChannelLogo } from '@/components/channel-logo'
import { orderTypeHint, orderTypeName, orderTypes, type OrderTypeRow } from '@/lib/order-types'
import { requireAnyPermission } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'
import { saveOrderTypes } from './actions'

export default async function OrderTypesPage({ params }: { params: Promise<{ id: string; outletId: string }> }) {
  const { id, outletId } = await params
  const { supabase } = await requireUser()
  await requireAnyPermission(supabase, id, ['manage_charges'], `/usaha/${id}/outlet/${outletId}`)
  const [settings, charges, channels, canEdit] = await Promise.all([
    supabase.from('order_type_settings').select('order_type, enabled, queue_number, service_charge').eq('outlet_id', outletId),
    supabase.from('charge_settings').select('service_enabled').eq('outlet_id', outletId).maybeSingle(),
    supabase.from('outlet_sales_channels').select('sales_channels (id, name, logo)').eq('outlet_id', outletId),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_charges' }),
  ])
  // Outlet sudah diperiksa di layout tab; setiap outlet selalu punya tiga baris.
  if (settings.error) throw new Error('Data tidak bisa dimuat')
  const byType = new Map((settings.data as OrderTypeRow[]).map(row => [row.order_type, row]))
  const rows = orderTypes.map(type => byType.get(type)).filter(row => row !== undefined)
  const editable = canEdit.data === true
  const serviceOn = charges.data?.service_enabled === true
  const activeChannels = (channels.data ?? [])
    .flatMap(row => (row.sales_channels ? [row.sales_channels as unknown as { id: string; name: string; logo: string | null }] : []))
    .sort((a, b) => a.name.localeCompare(b.name))
  const onlineOn = byType.get('online')?.enabled === true

  const channelSection = (
    <section aria-labelledby="kanal-outlet" className="rounded-md border border-line bg-surface-200 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="kanal-outlet" className="heading flex-1">
          Kanal Online di Outlet Ini
        </h2>
        <Link href={`/usaha/${id}/menu/kanal`} className="small font-semibold text-brand-strong underline">
          Atur di Kanal Online
        </Link>
      </div>
      {activeChannels.length ? (
        <ul className="mt-3 flex flex-wrap gap-3">
          {activeChannels.map(c => (
            <li key={c.id} className="flex items-center gap-2 rounded-md border border-line px-3 py-2">
              <ChannelLogo logo={c.logo} name={c.name} size={24} />
              <span className="font-semibold">{c.name}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small mt-2 text-ink-muted">Belum ada kanal yang aktif di outlet ini.</p>
      )}
      {!onlineOn && activeChannels.length > 0 && (
        <p className="small mt-3 text-ink-muted">Jenis pesanan Online sedang nonaktif, jadi kanal ini belum bisa dipilih kasir.</p>
      )}
    </section>
  )

  const cell = (row: OrderTypeRow, field: 'enabled' | 'queue' | 'service', value: boolean, label: string) =>
    editable ? (
      <input
        type="checkbox"
        role="switch"
        name={`${row.order_type}:${field}`}
        defaultChecked={value}
        aria-label={`${label} untuk ${orderTypeName[row.order_type]}`}
        className="switch"
      />
    ) : (
      <span className={value ? 'tag tag-ok' : 'tag'}>{value ? 'Ya' : 'Tidak'}</span>
    )

  const table = (
    <div className="rounded-md border border-line bg-surface-200">
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Jenis Pesanan</th>
            <th scope="col" className="w-28">
              Aktif
            </th>
            <th scope="col" className="w-36">
              Nomor Antrean
            </th>
            <th scope="col" className="w-32">
              Kena Service
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.order_type} className={row.enabled ? '' : 'text-ink-muted'}>
              <td>
                <span className="font-semibold">{orderTypeName[row.order_type]}</span>
                <span className="small block text-ink-muted">{orderTypeHint[row.order_type]}</span>
              </td>
              <td>{cell(row, 'enabled', row.enabled, 'Aktif')}</td>
              <td>{cell(row, 'queue', row.queue_number, 'Nomor antrean')}</td>
              <td>{cell(row, 'service', row.service_charge, 'Kena service')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )

  return (
    <div className="space-y-4">
      <p className="small text-ink-muted">
        Minimal satu jenis harus aktif. Nomor antrean mulai dari 1 setiap hari bisnis dan tercetak di struk serta tiket
        dapur. Perubahan berlaku untuk pesanan baru.
      </p>

      {!serviceOn && (
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Service charge outlet ini sedang nonaktif, jadi kolom Kena Service belum berpengaruh. Atur di tab{' '}
          <Link href={`/usaha/${id}/outlet/${outletId}/pajak`} className="font-semibold text-brand-strong underline">
            Pajak & Service
          </Link>
          .
        </p>
      )}

      {editable ? (
        <ActionForm action={saveOrderTypes} submit="Simpan Jenis Pesanan">
          <input type="hidden" name="business" value={id} />
          <input type="hidden" name="outlet" value={outletId} />
          {table}
        </ActionForm>
      ) : (
        <>
          <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
            Anda hanya bisa melihat. Izin atur pajak & service diberikan pemilik usaha.
          </p>
          {table}
        </>
      )}

      {channelSection}
    </div>
  )
}
