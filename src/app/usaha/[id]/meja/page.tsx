import { OutletPicker, pickOutlet, type PickerOutlet } from '@/components/outlet-picker'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'
import type { DiningTable, TableArea } from '@/lib/table-order'
import { SeatingView } from './seating-view'

/** Meja untuk HP pelayan/GRO: status meja, pasangkan pesanan ke meja, Pelanggan Pulang, Meja Siap. */
export default async function SeatingPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ outlet?: string }>
}) {
  const { id } = await params
  const search = await searchParams
  const { supabase } = await requireUser()
  const chosen = await chosenOutlet(id)
  const [outlets, can] = await Promise.all([
    supabase.from('outlets').select('id, code, name, active, timezone, pos_mode').eq('business_id', id).eq('active', true).order('code'),
    supabase.rpc('can_i', {
      target_business: id,
      target_permission: 'manage_seating',
    }),
  ])
  if (outlets.error) throw new Error('Data tidak bisa dimuat')
  const heading = <h1 className="title">Meja</h1>
  // Tahap M1: hanya outlet Mode Lengkap yang punya Meja.
  const fullOutlets = (outlets.data as (PickerOutlet & { timezone: string; pos_mode: string })[]).filter(o => o.pos_mode !== 'simple')
  const outlet = pickOutlet(fullOutlets, chosen)
  if (!outlet && outlets.data.length > 0) {
    return (
      <div className="space-y-4">
        {heading}
        <p className="small text-ink-muted">Outlet Anda memakai Mode Sederhana (bayar di depan saja), jadi tidak ada Meja.</p>
      </div>
    )
  }
  if (can.data !== true || !outlet) {
    return (
      <div className="space-y-4">
        {heading}
        <p className="small text-ink-muted">
          {outlet ? 'Anda tidak punya izin Atur Tempat Duduk. Minta pemilik usaha mengaktifkannya di menu Izin.' : 'Anda belum punya akses ke outlet mana pun.'}
        </p>
      </div>
    )
  }
  const [areas, tables] = await Promise.all([
    supabase.from('table_areas').select('id, name').eq('outlet_id', outlet.id).order('name'),
    supabase.from('dining_tables').select('id, name, area_id').eq('outlet_id', outlet.id).eq('active', true),
  ])
  if (areas.error || tables.error) throw new Error('Data tidak bisa dimuat')
  const sorted = (tables.data as DiningTable[]).sort((a, b) => a.name.localeCompare(b.name, 'id', { numeric: true }))
  return (
    <div className="max-w-xl space-y-4">
      {heading}
      <OutletPicker outlets={fullOutlets} current={outlet.id} all={chosen === null} />
      <SeatingView key={outlet.id} outletId={outlet.id} timezone={outlet.timezone} areas={areas.data as TableArea[]} tables={sorted} />
    </div>
  )
}
