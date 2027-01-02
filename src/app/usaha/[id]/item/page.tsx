import { Pencil, Plus, Search, Trash2 } from 'lucide-react'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { CancelLink, Confirm, Drawer } from '@/components/overlay'
import { PageTitle } from '@/components/page-title'
import { Select } from '@/components/select'
import { formatAmount } from '@/lib/menu'
import { formatBusinessDate } from '@/lib/shifts'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'
import { businessToday, costTreatmentLabel, formatUnitPrice } from '@/lib/bom'
import { addPurchaseUom, deletePurchaseUom, saveItem, saveItemOutlets, setDefaultPurchase, setItemPrice } from './actions'
import { ExcelMenu } from './excel-menu'
import { CategoryFields, UomSelect } from './item-fields'
import { ItemTabs } from './item-tabs'

type Search = { panel?: string; item?: string; hapus?: string; q?: string; kategori?: string; status?: string }

interface Item {
  id: string
  code: string
  name: string
  category_id: string
  subcategory_id: string | null
  stock_uom_id: string
  default_purchase_uom_id: string | null
  active: boolean
}

interface PurchaseRow {
  id: string
  item_id: string
  uom_id: string
  factor: number
  valid_from: string
}

/** Isi kemasan: tanpa nol di belakang koma. */
const formatFactor = (n: number) => (Number.isInteger(n) ? formatAmount(n) : String(n).replace('.', ','))

/** Item Master (tahap I1): daftar, cari, tambah, dan ubah item beserta satuan beli dan outletnya. */
export default async function ItemsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const { id } = await params
  const search = await searchParams
  const { supabase } = await requireUser()
  const { canEdit } = await requireInventory(supabase, id)
  const [items, categories, uoms, purchase, outlets, earliestResult] = await Promise.all([
    supabase
      .from('items')
      .select('id, code, name, category_id, subcategory_id, stock_uom_id, default_purchase_uom_id, active')
      .eq('business_id', id)
      .order('code'),
    supabase.from('item_categories').select('id, parent_id, name, cost_treatment, active').eq('business_id', id).order('position').order('name'),
    supabase.from('uoms').select('id, name, active').eq('business_id', id).order('position').order('name'),
    supabase
      .from('item_purchase_uoms')
      .select('id, item_id, uom_id, factor, valid_from')
      .eq('business_id', id)
      .order('valid_from', { ascending: false }),
    supabase.from('outlets').select('id, code, name, active, timezone, day_cutoff_minutes').eq('business_id', id).order('code'),
    supabase.rpc('cost_earliest', { target_business: id }),
  ])
  if (items.error || categories.error || uoms.error || purchase.error || outlets.error) throw new Error('Data tidak bisa dimuat')

  const base = `/usaha/${id}/item`
  // Hari bisnis, bukan tanggal kalender: lewat tengah malam sebelum jam ganti hari masih hari kemarin.
  const today = businessToday(outlets.data.filter(o => o.active))
  // Harga awal boleh bertanggal mundur sampai hari pertama data penjualan, di dalam periode yang belum dikunci.
  const earliest = (earliestResult.data as string | null) ?? today
  const all = items.data as Item[]
  const uomName = new Map(uoms.data.map(u => [u.id, u.name]))
  const catName = new Map(categories.data.map(c => [c.id, c.name]))
  const expensed = new Set(categories.data.filter(c => c.cost_treatment === 'expense').map(c => c.id))
  const rows = (purchase.data as PurchaseRow[]).map(r => ({ ...r, factor: Number(r.factor) }))
  /** Isi yang berlaku hari ini per satuan beli item, ditambah baris yang mulai berlaku nanti. */
  const purchaseOf = (item: string) => {
    const mine = rows.filter(r => r.item_id === item)
    const current = new Map<string, PurchaseRow>()
    for (const r of mine) if (r.valid_from <= today && !current.has(r.uom_id)) current.set(r.uom_id, r)
    return { all: mine, current: [...current.values()].sort((a, b) => b.factor - a.factor), upcoming: mine.filter(r => r.valid_from > today) }
  }

  const q = (search.q ?? '').trim().toLowerCase()
  const status = search.status === 'nonaktif' ? 'nonaktif' : search.status === 'semua' ? 'semua' : 'aktif'
  const shown = all.filter(
    i =>
      (status === 'semua' || i.active === (status === 'aktif')) &&
      (!search.kategori || i.category_id === search.kategori || i.subcategory_id === search.kategori) &&
      (!q || i.code.toLowerCase().includes(q) || i.name.toLowerCase().includes(q)),
  )

  const activeUoms = uoms.data.filter(u => u.active).map(u => ({ id: u.id, name: u.name }))
  const activeCategories = categories.data.filter(c => c.active).map(c => ({ id: c.id, name: c.name, parent_id: c.parent_id }))
  const adding = canEdit && search.panel === 'tambah'
  const editing = all.find(i => i.id === search.item)
  const outletRows = editing && outlets.data.length > 1 ? await itemOutletRows(supabase, editing.id) : []
  // Harga awal hanya terbaca pemegang Kelola Item Master atau Lihat Omzet; selain itu daftar kosong.
  const priceRows = editing ? await itemPriceRows(supabase, editing.id) : []
  const removing = canEdit && editing ? rows.find(r => r.id === search.hapus && r.item_id === editing.id) : undefined
  const hidden = <input type="hidden" name="business" value={id} />
  const listHref = (extra: Record<string, string | undefined>) => {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries({ q: search.q, kategori: search.kategori, status: search.status, ...extra })) if (v) p.set(k, v)
    const s = p.toString()
    return s ? `${base}?${s}` : base
  }
  const closeHref = listHref({})

  const itemFields = (item?: Item) => {
    const locked = item ? rows.some(r => r.item_id === item.id) : false
    // Pilihan tetap memuat kategori atau satuan item ini walau sudah nonaktif.
    const catOptions = item
      ? [...activeCategories, ...categories.data.filter(c => !c.active && (c.id === item.category_id || c.id === item.subcategory_id))]
      : activeCategories
    return (
      <>
        {hidden}
        {item && <input type="hidden" name="item" value={item.id} />}
        <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <label className="block">
            Kode Item
            <input className="field font-mono" name="code" defaultValue={item?.code} maxLength={30} required autoFocus={!item} placeholder="BRS-01" />
          </label>
          <label className="block">
            Nama Item
            <input className="field" name="name" defaultValue={item?.name} maxLength={80} required placeholder="Misalnya Beras Premium" />
          </label>
        </div>
        <CategoryFields categories={catOptions} defaultCategory={item?.category_id} defaultSubcategory={item?.subcategory_id} />
        {locked ? (
          <div>
            <input type="hidden" name="stock_uom" value={item!.stock_uom_id} />
            <p className="label">Satuan Stok</p>
            <p className="font-semibold">{uomName.get(item!.stock_uom_id)}</p>
            <span className="hint">Tidak bisa diganti karena isi satuan beli dihitung dari satuan ini.</span>
          </div>
        ) : (
          <UomSelect
            business={id}
            label="Satuan Stok"
            name="stock_uom"
            uoms={activeUoms}
            defaultValue={item?.stock_uom_id}
            canAdd={canEdit}
            placeholder="Pilih Satuan"
            help="Satuan terkecil yang dihitung saat opname dan dipakai resep, misalnya gram atau pcs."
          />
        )}
        {item && (
          <label className="flex cursor-pointer items-center gap-3">
            <input type="checkbox" name="active" defaultChecked={item.active} className="check" />
            Aktif
          </label>
        )}
      </>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex-1">
          <PageTitle title="Item Master">
            Bahan dan barang yang distok. Satu item punya satu satuan stok dan boleh punya beberapa satuan beli, misalnya dus, pack, dan pcs.
          </PageTitle>
        </div>
        {canEdit && (
          <Link href={listHref({ panel: 'tambah' })} scroll={false} className="btn btn-primary">
            <Plus className="size-4" />
            Tambah Item
          </Link>
        )}
      </div>
      <ItemTabs business={id} />

      {!canEdit && (
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Anda hanya bisa melihat. Izin Kelola Item Master diberikan pemilik usaha.
        </p>
      )}

      <form className="flex flex-wrap items-end gap-3" action={base}>
        <div className="flex min-w-48 flex-1 items-center gap-2">
          <label className="block flex-1">
            <span className="sr-only">Cari Item</span>
            <span className="relative block">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" />
              <input className="field pl-9" name="q" defaultValue={search.q} placeholder="Cari kode atau nama" />
            </span>
          </label>
          <ExcelMenu business={id} canEdit={canEdit} />
        </div>
        <div className="w-48">
          <Select
            label="Kategori"
            hideLabel
            name="kategori"
            defaultValue={search.kategori ?? ''}
            options={[
              { value: '', label: 'Semua Kategori' },
              ...categories.data.map(c => ({ value: c.id, label: c.parent_id ? `${catName.get(c.parent_id)} › ${c.name}` : c.name })),
            ]}
          />
        </div>
        <div className="w-36">
          <Select
            label="Status"
            hideLabel
            name="status"
            defaultValue={status}
            options={[
              { value: 'aktif', label: 'Aktif' },
              { value: 'nonaktif', label: 'Nonaktif' },
              { value: 'semua', label: 'Semua Status' },
            ]}
          />
        </div>
        <button className="btn">Tampilkan</button>
      </form>

      {shown.length === 0 ? (
        <div className="rounded-lg border border-line bg-surface-200 px-4 py-10 text-center">
          <p className="font-semibold">{all.length === 0 ? 'Belum ada item' : 'Tidak ada item yang cocok'}</p>
          <p className="small mx-auto mt-1 max-w-md text-ink-muted">
            {all.length === 0
              ? 'Tambah item satu per satu, atau impor sekaligus lewat tombol Excel di samping pencarian.'
              : 'Ganti kata pencarian, kategori, atau status.'}
          </p>
          {all.length === 0 && canEdit && (
            <div className="mt-4 flex justify-center gap-2">
              <Link href={listHref({ panel: 'tambah' })} scroll={false} className="btn btn-primary">
                <Plus className="size-4" />
                Tambah Item
              </Link>
            </div>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border border-line bg-surface-200">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col" className="max-sm:hidden">Kode</th>
                <th scope="col">Nama Item</th>
                <th scope="col" className="max-sm:hidden">Kategori</th>
                <th scope="col">Satuan<span className="max-sm:hidden"> Stok</span></th>
                <th scope="col" className="max-sm:hidden">Satuan Beli</th>
                <th scope="col" className="w-px">
                  <span className="sr-only">Aksi</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map(item => {
                const p = purchaseOf(item.id)
                const stock = uomName.get(item.stock_uom_id) ?? ''
                return (
                  <tr key={item.id} className={item.active ? '' : 'text-ink-muted'}>
                    <td className="font-mono whitespace-nowrap max-sm:hidden">{item.code}</td>
                    <td className="font-semibold">
                      {item.name}
                      {!item.active && <span className="tag ml-2">Nonaktif</span>}
                      <span className="small block font-normal text-ink-muted sm:hidden">
                        <span className="font-mono">{item.code}</span> · {catName.get(item.category_id)}
                      </span>
                    </td>
                    <td className="max-sm:hidden">
                      {catName.get(item.category_id)}
                      {expensed.has(item.category_id) && <span className="tag tag-warn ml-2">{costTreatmentLabel('expense')}</span>}
                      {item.subcategory_id && <span className="small block text-ink-muted">{catName.get(item.subcategory_id)}</span>}
                    </td>
                    <td>{stock}</td>
                    <td className="small max-sm:hidden">
                      {p.current.length === 0 ? (
                        <span className="text-ink-muted">Hanya {stock}</span>
                      ) : (
                        p.current.map(r => (
                          <span key={r.id} className="block whitespace-nowrap">
                            1 {uomName.get(r.uom_id)} = {formatFactor(r.factor)} {stock}
                            {item.default_purchase_uom_id === r.uom_id && <span className="tag ml-1">Bawaan</span>}
                          </span>
                        ))
                      )}
                    </td>
                    <td className="text-right">
                      <Link
                        href={listHref({ item: item.id })}
                        scroll={false}
                        className="btn btn-ghost btn-icon tip tip-left"
                        aria-label={`${canEdit ? 'Ubah' : 'Lihat'} item ${item.name}`}
                        data-tip={canEdit ? 'Ubah Item' : 'Lihat Item'}
                      >
                        <Pencil className="size-4" />
                      </Link>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="small text-ink-muted">
        {shown.length} dari {all.length} item.
      </p>

      {adding && (
        <Drawer title="Tambah Item" closeHref={closeHref}>
          <ActionForm action={saveItem} submit="Tambah Item" extra={<CancelLink href={closeHref} />}>
            {itemFields()}
            <p className="small text-ink-muted">Setelah disimpan, tambahkan satuan beli seperti dus atau sak beserta isinya.</p>
          </ActionForm>
        </Drawer>
      )}

      {editing && (
        <Drawer title={`${editing.code} ${editing.name}`} closeHref={closeHref}>
          <div className="space-y-8">
            {canEdit ? (
              <ActionForm action={saveItem} submit="Simpan Item">
                {itemFields(editing)}
              </ActionForm>
            ) : (
              <dl className="grid grid-cols-[8rem_1fr] gap-y-2">
                <dt className="text-ink-muted">Kategori</dt>
                <dd>
                  {catName.get(editing.category_id)}
                  {editing.subcategory_id && ` › ${catName.get(editing.subcategory_id)}`}
                </dd>
                <dt className="text-ink-muted">Satuan Stok</dt>
                <dd>{uomName.get(editing.stock_uom_id)}</dd>
              </dl>
            )}

            <PurchaseSection
              business={id}
              item={editing}
              canEdit={canEdit}
              stock={uomName.get(editing.stock_uom_id) ?? ''}
              uomName={uomName}
              activeUoms={activeUoms.filter(u => u.id !== editing.stock_uom_id)}
              data={purchaseOf(editing.id)}
              today={today}
              deleteHref={row => listHref({ item: editing.id, hapus: row })}
            />

            <PriceSection
              business={id}
              item={editing}
              canEdit={canEdit}
              stock={uomName.get(editing.stock_uom_id) ?? ''}
              uomName={uomName}
              units={[
                ...purchaseOf(editing.id).current.map(r => ({ id: r.uom_id, factor: Number(r.factor) })),
                { id: editing.stock_uom_id, factor: 1 },
              ]}
              defaultUom={editing.default_purchase_uom_id ?? editing.stock_uom_id}
              rows={priceRows}
              today={today}
              earliest={earliest}
              expensed={expensed.has(editing.category_id) ? (catName.get(editing.category_id) ?? '') : null}
            />

            {outlets.data.length > 1 && (
              <section className="space-y-3">
                <h3 className="heading">Aktif di Outlet</h3>
                <OutletForm business={id} item={editing.id} outlets={outlets.data} canEdit={canEdit} rows={outletRows} />
              </section>
            )}
          </div>
        </Drawer>
      )}

      {removing && editing && (
        <Confirm title="Hapus baris satuan beli?" closeHref={listHref({ item: editing.id })}>
          <p className="text-ink-muted">
            1 {uomName.get(removing.uom_id)} = {formatFactor(removing.factor)} {uomName.get(editing.stock_uom_id)}, berlaku sejak{' '}
            {formatBusinessDate(removing.valid_from)}. Hapus hanya bila salah input. Bila isi kemasan berubah, tambah baris baru dengan tanggal mulai
            berlaku.
          </p>
          <ActionForm
            action={deletePurchaseUom}
            submit="Hapus Baris"
            variant="danger-solid"
            extra={<CancelLink href={listHref({ item: editing.id })} />}
          >
            {hidden}
            <input type="hidden" name="item" value={editing.id} />
            <input type="hidden" name="row" value={removing.id} />
          </ActionForm>
        </Confirm>
      )}
    </div>
  )
}

type Client = Awaited<ReturnType<typeof requireUser>>['supabase']

async function itemPriceRows(supabase: Client, item: string) {
  const { data } = await supabase
    .from('item_prices')
    .select('id, valid_from, uom_id, uom_price, factor, unit_price')
    .eq('item_id', item)
    .order('valid_from', { ascending: false })
  return (data ?? []).map(r => ({ ...r, uom_price: Number(r.uom_price), factor: Number(r.factor), unit_price: Number(r.unit_price) })) as PriceRow[]
}

async function itemOutletRows(supabase: Client, item: string) {
  const { data } = await supabase.from('item_outlets').select('outlet_id, active').eq('item_id', item)
  return data ?? []
}

function OutletForm({
  business,
  item,
  outlets,
  canEdit,
  rows,
}: {
  business: string
  item: string
  outlets: { id: string; code: string; name: string; active: boolean }[]
  canEdit: boolean
  rows: { outlet_id: string; active: boolean }[]
}) {
  const on = new Set(rows.filter(r => r.active).map(r => r.outlet_id))
  const list = (
    <ul className="divide-y divide-line rounded-md border border-line">
      {outlets.map(outlet => (
        <li key={outlet.id}>
          <input type="hidden" name="shown" value={outlet.id} />
          <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-surface-100">
            <input type="checkbox" name="outlet" value={outlet.id} defaultChecked={on.has(outlet.id)} disabled={!canEdit} className="check" />
            <span className="w-14 font-mono">{outlet.code}</span>
            <span className="flex-1">{outlet.name}</span>
            {!outlet.active && <span className="tag">Nonaktif</span>}
          </label>
        </li>
      ))}
    </ul>
  )
  if (!canEdit) return list
  return (
    <ActionForm action={saveItemOutlets} submit="Simpan Outlet" primary={false}>
      <input type="hidden" name="business" value={business} />
      <input type="hidden" name="item" value={item} />
      {list}
      <span className="hint">Hanya outlet yang dicentang yang bisa memakai item ini untuk stok, opname, dan resep menu.</span>
    </ActionForm>
  )
}

function PurchaseSection({
  business,
  item,
  canEdit,
  stock,
  uomName,
  activeUoms,
  data,
  today,
  deleteHref,
}: {
  business: string
  item: Item
  canEdit: boolean
  stock: string
  uomName: Map<string, string>
  activeUoms: { id: string; name: string }[]
  data: { all: PurchaseRow[]; current: PurchaseRow[]; upcoming: PurchaseRow[] }
  today: string
  deleteHref: (row: string) => string
}) {
  const hidden = (
    <>
      <input type="hidden" name="business" value={business} />
      <input type="hidden" name="item" value={item.id} />
    </>
  )
  const currentIds = new Set(data.current.map(r => r.id))
  const history = data.all.filter(r => !currentIds.has(r.id))
  return (
    <section className="space-y-3">
      <div>
        <h3 className="heading">Satuan Beli</h3>
        <p className="small text-ink-muted">
          Isi dihitung dalam {stock}. {stock} sendiri selalu bisa dipakai membeli dengan isi 1. Isi kemasan berubah: tambah baris baru dengan tanggal
          mulai berlaku; transaksi lama tetap memakai isi lama.
        </p>
      </div>
      {data.all.length > 0 && (
        <ul className="divide-y divide-line rounded-md border border-line">
          {[...data.current, ...history].map(r => {
            const isCurrent = currentIds.has(r.id)
            const upcoming = r.valid_from > today
            return (
              <li key={r.id} className={`flex items-center gap-3 px-3 py-2 ${isCurrent || upcoming ? '' : 'text-ink-muted'}`}>
                <span className="flex-1">
                  1 {uomName.get(r.uom_id)} = <span className="font-mono">{formatFactor(Number(r.factor))}</span> {stock}
                  <span className="small block text-ink-muted">
                    {upcoming ? 'Mulai' : isCurrent ? 'Berlaku sejak' : 'Dulu, sejak'} {formatBusinessDate(r.valid_from)}
                  </span>
                </span>
                {isCurrent && item.default_purchase_uom_id === r.uom_id && <span className="tag">Bawaan</span>}
                {canEdit && isCurrent && item.default_purchase_uom_id !== r.uom_id && (
                  <ActionForm action={setDefaultPurchase} submit="Jadikan Bawaan" primary={false}>
                    {hidden}
                    <input type="hidden" name="uom" value={r.uom_id} />
                  </ActionForm>
                )}
                {canEdit && (
                  <Link
                    href={deleteHref(r.id)}
                    scroll={false}
                    className="btn btn-ghost btn-icon tip tip-left text-error"
                    aria-label={`Hapus ${uomName.get(r.uom_id)} sejak ${formatBusinessDate(r.valid_from)}`}
                    data-tip="Hapus Baris"
                  >
                    <Trash2 className="size-4" />
                  </Link>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {canEdit && (
        <div className="rounded-md border border-line p-3">
          <ActionForm action={addPurchaseUom} submit="Tambah Satuan Beli" primary={false}>
            {hidden}
            <div className="grid gap-4 sm:grid-cols-2">
              <UomSelect business={business} label="Satuan Beli" name="uom" uoms={activeUoms} canAdd placeholder="Pilih Satuan" />
              <label className="block">
                Isi dalam {stock}
                <input className="field font-mono" name="factor" inputMode="decimal" required placeholder="Misalnya 5000" />
              </label>
            </div>
            <label className="block w-48">
              Mulai Berlaku
              <input className="field" type="date" name="from" defaultValue={today} required />
            </label>
            <label className="flex cursor-pointer items-center gap-3">
              <input type="checkbox" name="default" className="check" defaultChecked={!item.default_purchase_uom_id} />
              Jadikan satuan beli bawaan
            </label>
          </ActionForm>
        </div>
      )}
    </section>
  )
}

interface PriceRow {
  id: string
  valid_from: string
  uom_id: string
  uom_price: number
  factor: number
  unit_price: number
}

/**
 * Harga awal (tahap I2): satu harga per item untuk seluruh usaha, berlaku mulai tanggalnya. Dipakai
 * menghitung HPP dari BoM sampai Procurement aktif (nanti diganti Moving Average per outlet).
 */
function PriceSection({
  business,
  item,
  canEdit,
  stock,
  uomName,
  units,
  defaultUom,
  rows,
  today,
  earliest,
  expensed,
}: {
  business: string
  item: Item
  canEdit: boolean
  stock: string
  uomName: Map<string, string>
  units: { id: string; factor: number }[]
  defaultUom: string
  rows: PriceRow[]
  today: string
  /** Tanggal paling awal untuk harga awal. */
  earliest: string
  /** Nama kategori bila item ini langsung dibebankan. */
  expensed: string | null
}) {
  const current = rows.find(r => r.valid_from <= today)
  const shown = rows.filter(r => r.valid_from > today || r === current)
  const older = rows.filter(r => r.valid_from < today && r !== current).slice(0, 3)
  const line = (r: PriceRow) =>
    r.uom_id === item.stock_uom_id
      ? `${formatUnitPrice(r.uom_price)} per ${stock}`
      : `${formatUnitPrice(r.uom_price)} per ${uomName.get(r.uom_id)} (${formatUnitPrice(r.unit_price)} per ${stock})`
  return (
    <section className="space-y-3">
      <div>
        <h3 className="heading">Harga Awal</h3>
        <p className="small text-ink-muted">
          Harga beli untuk menghitung HPP dari BoM, satu harga untuk semua outlet. Harga berubah: isi harga baru dengan tanggal mulai berlaku;
          penjualan yang sudah di-Settlement tidak berubah.
        </p>
      </div>
      {expensed !== null && (
        <p role="note" className="small rounded-md border border-line bg-surface-200 px-3 py-2">
          Kategori {expensed} langsung dibebankan saat dibeli. Di BoM biaya item ini dihitung 0, jadi harga awal di sini hanya acuan harga beli dan
          tidak dipakai untuk HPP.
        </p>
      )}
      {rows.length === 0 ? (
        <p className="small rounded-md border border-dashed border-line px-3 py-3 text-ink-muted">
          {canEdit
            ? expensed !== null
              ? 'Belum ada harga. Tidak wajib untuk item yang langsung dibebankan.'
              : 'Belum ada harga. Menu yang memakai item ini belum bisa dihitung HPP-nya.'
            : 'Belum ada harga, atau Anda tidak punya izin melihatnya.'}
        </p>
      ) : (
        <ul className="divide-y divide-line rounded-md border border-line">
          {[...shown, ...older].map(r => (
            <li key={r.id} className={`px-3 py-2 ${r === current || r.valid_from > today ? '' : 'text-ink-muted'}`}>
              <span className="font-mono">{line(r)}</span>
              <span className="small block text-ink-muted">
                {r.valid_from > today ? 'Mulai' : r === current ? 'Berlaku sejak' : 'Dulu, sejak'} {formatBusinessDate(r.valid_from)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <div className="rounded-md border border-line p-3">
          <ActionForm action={setItemPrice} submit="Simpan Harga" primary={false}>
            <input type="hidden" name="business" value={business} />
            <input type="hidden" name="item" value={item.id} />
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                Harga
                <span className="relative mt-1 block">
                  <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-ink-muted">Rp</span>
                  <input className="field mt-0 pl-10 font-mono" name="price" inputMode="decimal" required placeholder="250.000" />
                </span>
              </label>
              <Select
                label="Per Satuan"
                name="uom"
                defaultValue={units.some(u => u.id === defaultUom) ? defaultUom : item.stock_uom_id}
                options={units.map(u => ({
                  value: u.id,
                  label: uomName.get(u.id) ?? '',
                  hint: u.id === item.stock_uom_id ? 'Satuan stok' : `${formatFactor(u.factor)} ${stock}`,
                }))}
              />
            </div>
            <label className="block w-48">
              Mulai Berlaku
              <input className="field" type="date" name="from" defaultValue={today} min={earliest} required />
            </label>
            <span className="hint">
              Tanggal yang sama diisi lagi menimpa harga tanggal itu. Tanggal mundur paling awal {formatBusinessDate(earliest)}; HPP penjualan lama
              diisi lewat Hitung Ulang HPP.
            </span>
          </ActionForm>
        </div>
      )}
    </section>
  )
}
