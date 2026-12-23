import { OutletPicker, pickOutlet, type PickerOutlet } from '@/components/outlet-picker'
import { todayIn } from '@/lib/dashboard'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'
import type { DiningTable, TableArea } from '@/lib/table-order'
import { waiterMenu, type RawMenu } from '@/lib/waiter-order'
import { loadPriceChanges, priceTimezone } from '../menu/jadwal'
import { OrderPad } from './order-pad'

/** Pesanan dari HP: pelayan memilih meja dan menu, lalu mengirimnya ke tablet kasir. */
export default async function WaiterOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, user } = await requireUser()
  const chosen = await chosenOutlet(id)
  const [outlets, can] = await Promise.all([
    supabase.from('outlets').select('id, code, name, active, timezone, pos_mode').eq('business_id', id).eq('active', true).order('code'),
    supabase.rpc('can_i', { target_business: id, target_permission: 'take_order' }),
  ])
  if (outlets.error) throw new Error('Data tidak bisa dimuat')
  const heading = <h1 className="title">Pesanan dari HP</h1>
  // Tahap M1: hanya outlet Mode Lengkap yang punya Pesanan dari HP.
  const fullOutlets = (outlets.data as (PickerOutlet & { timezone: string; pos_mode: string })[]).filter(o => o.pos_mode !== 'simple')
  const outlet = pickOutlet(fullOutlets, chosen)
  if (!outlet && outlets.data.length > 0) {
    return (
      <div className="space-y-4">
        {heading}
        <p className="small text-ink-muted">Outlet Anda memakai Mode Sederhana (bayar di depan saja), jadi tidak ada Pesanan dari HP.</p>
      </div>
    )
  }
  if (can.data !== true || !outlet) {
    return (
      <div className="space-y-4">
        {heading}
        <p className="small text-ink-muted">
          {outlet
            ? 'Anda tidak punya izin Kirim Pesanan dari HP. Minta pemilik usaha mengaktifkannya di menu Izin.'
            : 'Anda belum punya akses ke outlet mana pun.'}
        </p>
      </div>
    )
  }
  const o = outlet.id
  const r = await Promise.all([
    supabase.from('menu_categories').select('id, name').eq('business_id', id).eq('active', true).order('position').order('name'),
    supabase.from('menu_items').select('id, category_id, name, price').eq('business_id', id).eq('active', true).order('name'),
    supabase.from('outlet_menu_items').select('menu_item_id, price, available').eq('outlet_id', o),
    supabase.from('modifier_groups').select('id, name, min_select, max_select').eq('business_id', id).eq('active', true),
    supabase.from('modifiers').select('id, group_id, name, extra_price').eq('business_id', id).eq('active', true).order('position').order('name'),
    supabase.from('item_modifier_groups').select('menu_item_id, group_id').eq('business_id', id).order('position'),
    supabase.from('table_areas').select('id, name').eq('outlet_id', o).order('name'),
    supabase.from('dining_tables').select('id, name, area_id').eq('outlet_id', o).eq('active', true),
  ])
  // Tahap H1: harga yang berlaku hari ini (server menghitung ulang harga saat pesanan masuk).
  const schedule = await loadPriceChanges(supabase, id)
  if (r.some(x => x.error) || !schedule.data) throw new Error('Data tidak bisa dimuat')
  const [categories, items, outletItems, groups, modifiers, links, areas, tables] = r.map(x => x.data)
  const menu = waiterMenu({
    categories,
    items,
    outletItems,
    groups,
    modifiers,
    links,
    pricing: { changes: schedule.data, outletId: o, date: todayIn(priceTimezone) },
  } as RawMenu)
  const sorted = (tables as DiningTable[]).sort((a, b) => a.name.localeCompare(b.name, 'id', { numeric: true }))
  return (
    <div className="max-w-xl space-y-4">
      {heading}
      <OutletPicker outlets={fullOutlets} current={outlet.id} all={chosen === null} />
      <OrderPad
        key={outlet.id}
        outletId={outlet.id}
        userId={user.id}
        timezone={outlet.timezone}
        areas={areas as TableArea[]}
        tables={sorted}
        categories={menu.categories}
        items={menu.items}
      />
    </div>
  )
}
