import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { orderTypeHint, orderTypeName, orderTypes, type OrderTypeRow } from '@/lib/order-types'
import { requireUser } from '@/lib/supabase/server'
import { saveOrderTypes } from './actions'

export default async function OrderTypesPage({ params }: { params: Promise<{ id: string; outletId: string }> }) {
  const { id, outletId } = await params
  const { supabase } = await requireUser()
  const [settings, charges, canEdit] = await Promise.all([
    supabase.from('order_type_settings').select('order_type, enabled, queue_number, service_charge').eq('outlet_id', outletId),
    supabase.from('charge_settings').select('service_enabled').eq('outlet_id', outletId).maybeSingle(),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_charges' }),
  ])
  // Outlet sudah diperiksa di layout tab; setiap outlet selalu punya tiga baris.
  if (settings.error) throw new Error('Data tidak bisa dimuat')
  const byType = new Map((settings.data as OrderTypeRow[]).map(row => [row.order_type, row]))
  const rows = orderTypes.map(type => byType.get(type)).filter(row => row !== undefined)
  const editable = canEdit.data === true
  const serviceOn = charges.data?.service_enabled === true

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
    </div>
  )
}
