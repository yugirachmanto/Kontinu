import { Pencil, Plus } from 'lucide-react'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { CostCell } from '@/components/cost-cell'
import { CancelLink, Drawer } from '@/components/overlay'
import { Select } from '@/components/select'
import { foodCost, withIndirect, type BomOverview } from '@/lib/bom'
import { todayIn } from '@/lib/dashboard'
import { formatAmount, formatRupiah, revenueGroupLabel, selectionRule, type RevenueGroup } from '@/lib/menu'
import { basePriceOn, outletPriceOn, upcoming } from '@/lib/prices'
import { activeProducts } from '@/lib/products'
import { requireAnyPermission } from '@/lib/supabase/access'
import { loadCosts } from '@/lib/supabase/costs'
import { requireUser } from '@/lib/supabase/server'
import { StartDateField } from '@/components/start-date-field'
import { addItem, setItemActive, updateItem } from './actions'
import { CategoryPicker } from './category-picker'
import { formatDate, loadPriceChanges, priceTimezone } from './jadwal'

type Search = { panel?: string; menu?: string; di?: string }

interface Item {
  id: string
  category_id: string
  name: string
  price: number
  active: boolean
}

interface Group {
  id: string
  name: string
  min_select: number
  max_select: number
  active: boolean
}

export default async function MenuPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Search>
}) {
  const { id } = await params
  const search = await searchParams
  const { supabase } = await requireUser()
  await requireAnyPermission(supabase, id, ['manage_menu'])
  const [categories, items, groups, links, canEdit, costs, subs, outlets, stations, overrides, categoryStations, schedule] = await Promise.all([
    supabase.from('menu_categories').select('id, name, active, revenue_group').eq('business_id', id).order('position').order('name'),
    supabase.from('menu_items').select('id, category_id, name, price, active').eq('business_id', id).order('name'),
    supabase.from('modifier_groups').select('id, name, min_select, max_select, active').eq('business_id', id).order('name'),
    supabase.from('item_modifier_groups').select('menu_item_id, group_id').eq('business_id', id),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_menu' }),
    // HPP dari BoM (tahap I2): hanya bila Inventory aktif; selain itu fungsi menolak dan daftar ini kosong.
    supabase.rpc('bom_overview', { target_business: id }),
    supabase.from('subscriptions').select('product, active_until').eq('business_id', id),
    // Tahap K1: stall khusus menu per outlet. Hanya outlet yang bisa diakses yang terbaca.
    supabase.from('outlets').select('id, code, name').eq('business_id', id).eq('active', true).order('code'),
    supabase.from('stations').select('id, outlet_id, name').eq('business_id', id).eq('active', true).order('position').order('name'),
    supabase.from('outlet_menu_items').select('outlet_id, menu_item_id, station_id, price').eq('business_id', id),
    supabase.from('outlet_category_stations').select('outlet_id, category_id, station_id').eq('business_id', id),
    // Tahap H1: jadwal harga. Daftar menampilkan harga dasar hari ini.
    loadPriceChanges(supabase, id),
  ])
  if (categories.error || items.error || groups.error || links.error || !schedule.data) throw new Error('Data tidak bisa dimuat')

  // Hanya untuk tampilan; database yang menolak bila tidak berizin.
  const editable = canEdit.data === true
  // Pelanggan POS saja tidak punya HPP (keputusan 16 Desember nomor 4): field, kolom, dan peringatan HPP disembunyikan.
  const inventory = activeProducts(subs.data ?? [], todayIn('Asia/Jakarta')).has('purchasing_inventory')
  const showCost = editable && inventory
  const base = `/usaha/${id}/menu`
  const today = todayIn(priceTimezone)
  const changes = schedule.data
  const allItems = (items.data as Item[]).map(i => ({ ...i, price: basePriceOn(changes, i.id, today, i.price) }))
  // Perubahan harga dasar yang sudah dijadwalkan tetapi belum berlaku.
  const pending = (itemId: string) => upcoming(changes.filter(c => c.level === 'base' && c.menu_item_id === itemId), today)[0]
  const pendingHint = (itemId: string) => {
    const next = pending(itemId)
    return next ? <span className="tag">{formatRupiah(next.price!)} mulai {formatDate(next.valid_from)}</span> : null
  }
  const allGroups = groups.data as Group[]
  const overview = costs.error ? null : (costs.data as BomOverview)
  const bps = overview?.indirect_cost_bps ?? 0
  const hasBom = new Set((overview?.menus ?? []).filter(m => m.version !== null).map(m => m.id))
  // HPP mengikuti pilihan outlet di header; food cost memakai harga jual outlet itu, atau harga dasar.
  const hpp = showCost ? await loadCosts(supabase, id) : null
  const sellPrice = (item: Item) => {
    if (!hpp?.outlet) return item.price
    const own = (overrides.data ?? []).find(r => r.outlet_id === hpp.outlet && r.menu_item_id === item.id)?.price as number | null | undefined
    return outletPriceOn(changes, item.id, hpp.outlet, today, own ?? null) ?? item.price
  }
  const costCell = (item: Item, prefix?: string) => {
    const cost = hpp?.menu.get(item.id)
    if (cost?.direct == null) return null
    const share = foodCost(withIndirect(cost.direct, bps), sellPrice(item))
    return <CostCell prefix={prefix} cost={cost} bps={bps} names={hpp!.names} note={share ? `Food cost ${share}` : undefined} />
  }
  const groupName = new Map(allGroups.map(g => [g.id, g.name]))
  const groupsOf = (itemId: string) => links.data.filter(l => l.menu_item_id === itemId).map(l => l.group_id as string)
  const itemsIn = (categoryId: string) => allItems.filter(i => i.category_id === categoryId)

  const editingItem = editable ? allItems.find(i => i.id === search.menu) : undefined
  const activeItems = allItems.filter(i => i.active).length
  // Menu aktif di kategori aktif yang belum punya BoM: laporan laba dan jurnal HPP-nya jadi tidak lengkap.
  const activeCategory = new Set(categories.data.filter(c => c.active).map(c => c.id as string))
  const missingCost = (item: Item) => item.active && activeCategory.has(item.category_id) && !hasBom.has(item.id)
  const costGaps = showCost ? allItems.filter(missingCost) : []
  // Menu aktif di kategori nonaktif tidak tampil di POS (aturan sama dengan kasir dan server).
  const offPos = (item: Item) => item.active && !activeCategory.has(item.category_id)
  const offCategories = categories.data.filter(c => !c.active && itemsIn(c.id as string).some(i => i.active))
  const statusTag = (item: Item) =>
    offPos(item) ? (
      <span className="tag tag-warn">Tidak Tampil di POS</span>
    ) : (
      <span className={item.active ? 'tag tag-ok' : 'tag'}>{item.active ? 'Aktif' : 'Nonaktif'}</span>
    )
  const hidden = <input type="hidden" name="business" value={id} />
  // Pilihan stall hanya untuk outlet yang punya lebih dari satu stall aktif.
  const stallOutlets = (outlets.data ?? [])
    .map(o => ({ ...o, stations: (stations.data ?? []).filter(s => s.outlet_id === o.id) }))
    .filter(o => o.stations.length > 1)
  // Nama stall yang dipakai bila menu ikut kategori: stall kategori, kalau tidak ada stall pertama.
  const categoryStationName = (outlet: (typeof stallOutlets)[number], categoryId: string) => {
    const mapped = (categoryStations.data ?? []).find(c => c.outlet_id === outlet.id && c.category_id === categoryId)?.station_id
    return (outlet.stations.find(s => s.id === mapped) ?? outlet.stations[0])?.name
  }
  const overrideOf = (outletId: string, itemId: string) =>
    (overrides.data ?? []).find(r => r.outlet_id === outletId && r.menu_item_id === itemId)?.station_id as string | undefined

  const itemFields = (item?: Item) => {
    const attached = item ? groupsOf(item.id) : []
    // Grup nonaktif tetap ditampilkan bila masih terpasang, agar bisa dilepas.
    const choices = allGroups.filter(g => g.active || attached.includes(g.id))
    return (
      <>
        <label className="block">
          Nama Menu
          <input className="field" name="name" defaultValue={item?.name} maxLength={60} autoFocus={!item} required />
        </label>
        <CategoryPicker
          business={id}
          categories={categories.data.map(c => ({
            id: c.id,
            name: c.name,
            active: c.active,
            group: c.revenue_group as RevenueGroup,
            items: itemsIn(c.id).length,
            stations: Object.fromEntries(
              (categoryStations.data ?? []).filter(r => r.category_id === c.id).map(r => [r.outlet_id as string, r.station_id as string]),
            ),
          }))}
          defaultValue={item?.category_id ?? search.di ?? categories.data[0]?.id}
          stallOutlets={stallOutlets.map(o => ({ id: o.id, name: o.name, stations: o.stations.map(s => ({ id: s.id, name: s.name })) }))}
        />
        <label className="block">
          Harga Dasar
          <div className="relative mt-1">
            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-ink-muted">Rp</span>
            <input
              className="field mt-0 pl-10 font-mono"
              name="price"
              inputMode="numeric"
              defaultValue={item ? formatAmount(item.price) : ''}
              placeholder="18.000"
              required
            />
          </div>
          <span className="hint">Berlaku di semua outlet. Harga khusus per outlet diatur di halaman outlet, tab Menu.</span>
        </label>
        {item && <StartDateField today={today} hint="Isi bila harga dasar diubah. Hari ini berarti langsung berlaku; penjualan sebelumnya tidak berubah." />}
        <fieldset className="space-y-2">
          <legend className="mb-1">Pilihan Tambahan</legend>
          {choices.length === 0 ? (
            <p className="small rounded-md border border-dashed border-line px-3 py-3 text-ink-muted">
              Belum ada grup pilihan. Buat dulu di{' '}
              <Link href={`${base}/pilihan`} className="font-semibold text-brand-strong underline">
                Pilihan Tambahan
              </Link>
              , misalnya Level pedas atau Topping.
            </p>
          ) : (
            <ul className="divide-y divide-line rounded-md border border-line">
              {choices.map(group => (
                <li key={group.id}>
                  <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-surface-100">
                    <input
                      type="checkbox"
                      name="group"
                      value={group.id}
                      defaultChecked={attached.includes(group.id)}
                      className="check"
                    />
                    <span className="flex-1">{group.name}</span>
                    <span className="small text-ink-muted">
                      {group.active ? selectionRule(group.min_select, group.max_select) : 'Nonaktif'}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        {stallOutlets.length > 0 && (
          <fieldset className="space-y-3">
            <legend className="mb-1">Stall per Outlet</legend>
            <p className="small text-ink-muted">Tempat CO menu ini dicetak. Ikut Kategori memakai stall kategori, yang diatur di Kelola Kategori atau di tab Stall outlet.</p>
            {stallOutlets.map(o => {
              const current = item ? overrideOf(o.id, item.id) : undefined
              return (
                <div key={o.id}>
                  <input type="hidden" name="stall_outlet" value={o.id} />
                  <Select
                    label={stallOutlets.length > 1 ? `${o.code} · ${o.name}` : o.name}
                    name={`stall:${o.id}`}
                    defaultValue={current && o.stations.some(s => s.id === current) ? current : ''}
                    options={[
                      { value: '', label: item ? `Ikut Kategori (${categoryStationName(o, item.category_id)})` : 'Ikut Kategori' },
                      ...o.stations.map(s => ({ value: s.id, label: s.name })),
                    ]}
                  />
                </div>
              )
            })}
          </fieldset>
        )}
      </>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex-1">
          <h1 className="title">Daftar Menu</h1>
          <p className="small mt-1 text-ink-muted">
            {activeItems} menu aktif · {categories.data.length} kategori. Berlaku untuk semua outlet.
            {hpp && ` HPP per hari ini, ${hpp.label}.`}
          </p>
        </div>
        {editable && (
          <Link href={`${base}/jadwal`} className="btn">
            Jadwal Harga
          </Link>
        )}
        {editable && (
          <Link href={`${base}?panel=tambah-menu`} scroll={false} className="btn btn-primary">
            <Plus className="size-4" />
            Tambah Menu
          </Link>
        )}
      </div>

      {!editable && (
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Anda hanya bisa melihat. Izin ubah menu diberikan pemilik usaha.
        </p>
      )}

      {costGaps.length > 0 && (
        <div role="status" className="small rounded-md border border-line bg-surface-200 px-4 py-3">
          <p className="font-semibold">
            {costGaps.length} menu aktif belum punya BoM
          </p>
          <p className="mt-1 text-ink-muted">
            Penjualannya tetap jalan, tapi HPP menu ini belum bisa dihitung. Lengkapi di{' '}
            <Link href={`/usaha/${id}/bom`} className="font-semibold text-brand-strong underline">
              BoM
            </Link>
            :{' '}
            {costGaps.slice(0, 5).map(i => i.name).join(', ')}
            {costGaps.length > 5 ? `, dan ${costGaps.length - 5} lainnya.` : '.'}
          </p>
        </div>
      )}

      {offCategories.length > 0 && (
        <div role="status" className="small rounded-md border border-line bg-surface-200 px-4 py-3">
          <p className="font-semibold">
            {offCategories.length === 1 ? `Kategori ${offCategories[0]!.name} nonaktif` : `${offCategories.length} kategori nonaktif`}
          </p>
          <p className="mt-1 text-ink-muted">
            Menu aktif di {offCategories.length === 1 ? 'kategori ini' : `kategori ${offCategories.map(c => c.name).join(', ')}`} tidak tampil di
            POS. {editable ? 'Aktifkan lewat Ubah Menu, lalu Kelola Kategori di pilihan Kategori.' : 'Pemegang izin ubah menu bisa mengaktifkannya.'}
          </p>
        </div>
      )}

      {categories.data.length === 0 && (
        <div className="card text-center">
          <p className="font-semibold">Belum Ada Menu</p>
          <p className="small mt-1 text-ink-muted">
            Klik Tambah Menu. Kategori seperti Makanan dan Minuman dibuat dari pilihan Kategori di form itu.
          </p>
        </div>
      )}

      {categories.data.map(category => {
        const inCategory = itemsIn(category.id)
        return (
          <section
            key={category.id}
            aria-labelledby={`kategori-${category.id}`}
            className="rounded-md border border-line bg-surface-200"
          >
            <div className="flex items-center gap-2 border-b border-line py-2 pr-2 pl-4">
              <h2 id={`kategori-${category.id}`} className={`heading ${category.active ? '' : 'text-ink-muted'}`}>
                {category.name}
              </h2>
              <span className="tag">{inCategory.length} menu</span>
              <span className="tag">{revenueGroupLabel(category.revenue_group as RevenueGroup)}</span>
              {!category.active && <span className="tag">Nonaktif</span>}
              {editable && (
                <div className="ml-auto">
                  <Link
                    href={`${base}?panel=tambah-menu&di=${category.id}`}
                    scroll={false}
                    className="btn btn-ghost btn-icon tip tip-left"
                    aria-label={`Tambah menu di ${category.name}`}
                    data-tip="Tambah Menu di Sini"
                  >
                    <Plus className="size-4" />
                  </Link>
                </div>
              )}
            </div>

            {inCategory.length === 0 ? (
              <p className="small px-4 py-4 text-ink-muted">Belum ada menu di kategori ini.</p>
            ) : (
              <>
              {/* HP: satu kartu per menu; nama, harga, dan status satu baris, rincian di bawahnya. */}
              <ul className="divide-y divide-line md:hidden">
                {inCategory.map(item => {
                  const attached = groupsOf(item.id)
                  return (
                    <li key={item.id} className={`flex items-start gap-2 px-3 py-3 ${item.active ? '' : 'text-ink-muted'}`}>
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="flex items-baseline gap-2">
                          <span className="min-w-0 flex-1 truncate font-semibold">{item.name}</span>
                          <span className="shrink-0 font-mono">{formatRupiah(item.price)}</span>
                        </p>
                        {pending(item.id) && <p className="small">{pendingHint(item.id)}</p>}
                        <div className="small flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-muted">
                          {statusTag(item)}
                          {showCost &&
                            (missingCost(item) ? (
                              <span className="tag tag-warn">Belum Ada BoM</span>
                            ) : (
                              (costCell(item, 'HPP') ?? <span>HPP —</span>)
                            ))}
                          {attached.length > 0 && <span className="min-w-0 truncate">{attached.map(g => groupName.get(g)).join(', ')}</span>}
                        </div>
                      </div>
                      {editable && (
                        <Link
                          href={`${base}?menu=${item.id}`}
                          scroll={false}
                          className="btn btn-ghost btn-icon tip tip-left -my-1 shrink-0"
                          aria-label={`Ubah Menu ${item.name}`}
                          data-tip="Ubah Menu"
                        >
                          <Pencil className="size-4" />
                        </Link>
                      )}
                    </li>
                  )
                })}
              </ul>
              <table className="data-table hidden md:table">
                <thead>
                  <tr>
                    <th scope="col">Menu</th>
                    <th scope="col" className="text-right">
                      Harga Dasar
                    </th>
                    {showCost && (
                      <th scope="col" className="text-right">
                        HPP
                      </th>
                    )}
                    <th scope="col">Pilihan Tambahan</th>
                    <th scope="col">Status</th>
                    {editable && (
                      <th scope="col" className="w-px">
                        <span className="sr-only">Aksi</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {inCategory.map(item => {
                    const attached = groupsOf(item.id)
                    return (
                      <tr key={item.id} className={item.active ? '' : 'text-ink-muted'}>
                        <td className="font-semibold">{item.name}</td>
                        <td className="text-right font-mono">
                          {formatRupiah(item.price)}
                          {pending(item.id) && <div className="small font-sans">{pendingHint(item.id)}</div>}
                        </td>
                        {showCost && (
                          <td className="text-right font-mono text-ink-muted">
                            {missingCost(item) ? (
                              <span className="tag tag-warn font-sans">Belum Ada BoM</span>
                            ) : (
                              (costCell(item) ?? '—')
                            )}
                          </td>
                        )}
                        <td className="small text-ink-muted">
                          {attached.length ? attached.map(g => groupName.get(g)).join(', ') : '—'}
                        </td>
                        <td>{statusTag(item)}</td>
                        {editable && (
                          <td className="text-right">
                            <Link
                              href={`${base}?menu=${item.id}`}
                              scroll={false}
                              className="btn btn-ghost btn-icon tip tip-left"
                              aria-label={`Ubah Menu ${item.name}`}
                              data-tip="Ubah Menu"
                            >
                              <Pencil className="size-4" />
                            </Link>
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              </>
            )}
          </section>
        )
      })}

      {editable && search.panel === 'tambah-menu' && (
        <Drawer title="Tambah Menu" closeHref={base}>
          <ActionForm action={addItem} submit="Tambah Menu" extra={<CancelLink href={base} />}>
            {hidden}
            {itemFields()}
          </ActionForm>
        </Drawer>
      )}

      {editingItem && (
        <Drawer title={`Ubah ${editingItem.name}`} closeHref={base}>
          <div className="space-y-8">
            <ActionForm action={updateItem} submit="Simpan Perubahan" extra={<CancelLink href={base} />}>
              {hidden}
              <input type="hidden" name="item" value={editingItem.id} />
              {itemFields(editingItem)}
            </ActionForm>

            <div className="space-y-3 border-t border-line pt-6">
              <h3 className="font-semibold">{editingItem.active ? 'Nonaktifkan Menu' : 'Aktifkan Menu'}</h3>
              <p className="small text-ink-muted">
                {editingItem.active
                  ? 'Menu nonaktif tidak muncul di kasir di semua outlet. Riwayat penjualannya tetap utuh, dan bisa diaktifkan lagi.'
                  : 'Menu akan muncul lagi di kasir, kecuali outlet yang menandainya tidak dijual.'}
              </p>
              <ActionForm
                action={setItemActive}
                submit={editingItem.active ? `Nonaktifkan ${editingItem.name}` : `Aktifkan ${editingItem.name}`}
                variant={editingItem.active ? 'danger' : 'secondary'}
              >
                {hidden}
                <input type="hidden" name="item" value={editingItem.id} />
                <input type="hidden" name="active" value={String(!editingItem.active)} />
              </ActionForm>
            </div>
          </div>
        </Drawer>
      )}

    </div>
  )
}
