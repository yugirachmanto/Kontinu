import { Pencil, Plus, Trash2 } from 'lucide-react'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { CancelLink, Confirm, Drawer } from '@/components/overlay'
import { Select } from '@/components/select'
import { formatAmount, formatRupiah, selectionRule } from '@/lib/menu'
import { requireAnyPermission } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'
import {
  addCategory,
  addItem,
  deleteCategory,
  setCategoryActive,
  setItemActive,
  updateCategory,
  updateItem,
} from './actions'

type Search = { panel?: string; menu?: string; kategori?: string; 'hapus-kategori'?: string; di?: string }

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
  const [categories, items, groups, links, canEdit, costs] = await Promise.all([
    supabase.from('menu_categories').select('id, name, active').eq('business_id', id).order('position').order('name'),
    supabase.from('menu_items').select('id, category_id, name, price, active').eq('business_id', id).order('name'),
    supabase.from('modifier_groups').select('id, name, min_select, max_select, active').eq('business_id', id).order('name'),
    supabase.from('item_modifier_groups').select('menu_item_id, group_id').eq('business_id', id),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_menu' }),
    // HPP hanya terbaca pemegang izin ubah menu; selain itu daftar ini kosong.
    supabase.from('menu_costs').select('menu_item_id, cost').eq('business_id', id),
  ])
  if (categories.error || items.error || groups.error || links.error) throw new Error('Data tidak bisa dimuat')

  // Hanya untuk tampilan; database yang menolak bila tidak berizin.
  const editable = canEdit.data === true
  const base = `/usaha/${id}/menu`
  const allItems = items.data as Item[]
  const allGroups = groups.data as Group[]
  const costOf = new Map((costs.data ?? []).map(c => [c.menu_item_id as string, c.cost as number]))
  const groupName = new Map(allGroups.map(g => [g.id, g.name]))
  const groupsOf = (itemId: string) => links.data.filter(l => l.menu_item_id === itemId).map(l => l.group_id as string)
  const itemsIn = (categoryId: string) => allItems.filter(i => i.category_id === categoryId)

  const editingItem = editable ? allItems.find(i => i.id === search.menu) : undefined
  const editingCategory = editable ? categories.data.find(c => c.id === search.kategori) : undefined
  const deletingCategory = editable ? categories.data.find(c => c.id === search['hapus-kategori']) : undefined
  const activeItems = allItems.filter(i => i.active).length
  const hidden = <input type="hidden" name="business" value={id} />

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
        <Select
          label="Kategori"
          name="category"
          defaultValue={item?.category_id ?? search.di ?? categories.data[0]?.id}
          options={categories.data.map(c => ({ value: c.id, label: c.name, hint: c.active ? undefined : 'Nonaktif' }))}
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
        <label className="block">
          HPP (Opsional)
          <div className="relative mt-1">
            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-ink-muted">Rp</span>
            <input
              className="field mt-0 pl-10 font-mono"
              name="cost"
              inputMode="numeric"
              defaultValue={item && costOf.has(item.id) ? formatAmount(costOf.get(item.id)!) : ''}
              placeholder="6.500"
            />
          </div>
          <span className="hint">
            Biaya bahan langsung per porsi. Dipakai untuk mencatat biaya compliment; tidak terlihat kasir.
          </span>
        </label>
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
          </p>
        </div>
        {editable && (
          <div className="flex gap-2">
            <Link href={`${base}?panel=tambah-kategori`} scroll={false} className="btn">
              <Plus className="size-4" />
              Tambah Kategori
            </Link>
            {categories.data.length > 0 && (
              <Link href={`${base}?panel=tambah-menu`} scroll={false} className="btn btn-primary">
                <Plus className="size-4" />
                Tambah Menu
              </Link>
            )}
          </div>
        )}
      </div>

      {!editable && (
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Anda hanya bisa melihat. Izin ubah menu diberikan pemilik usaha.
        </p>
      )}

      {categories.data.length === 0 && (
        <div className="card text-center">
          <p className="font-semibold">Belum Ada Kategori</p>
          <p className="small mt-1 text-ink-muted">
            Buat kategori dulu, misalnya Makanan dan Minuman, lalu tambahkan menu ke dalamnya.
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
              {!category.active && <span className="tag">Nonaktif</span>}
              {editable && (
                <div className="ml-auto flex gap-1">
                  <Link
                    href={`${base}?panel=tambah-menu&di=${category.id}`}
                    scroll={false}
                    className="btn btn-ghost btn-icon tip tip-left"
                    aria-label={`Tambah menu di ${category.name}`}
                    data-tip="Tambah Menu di Sini"
                  >
                    <Plus className="size-4" />
                  </Link>
                  <Link
                    href={`${base}?kategori=${category.id}`}
                    scroll={false}
                    className="btn btn-ghost btn-icon tip tip-left"
                    aria-label={`Ubah Kategori ${category.name}`}
                    data-tip="Ubah Kategori"
                  >
                    <Pencil className="size-4" />
                  </Link>
                  {inCategory.length === 0 && (
                    <Link
                      href={`${base}?hapus-kategori=${category.id}`}
                      scroll={false}
                      className="btn btn-ghost btn-icon tip tip-left text-error"
                      aria-label={`Hapus Kategori ${category.name}`}
                      data-tip="Hapus Kategori"
                    >
                      <Trash2 className="size-4" />
                    </Link>
                  )}
                </div>
              )}
            </div>

            {inCategory.length === 0 ? (
              <p className="small px-4 py-4 text-ink-muted">Belum ada menu di kategori ini.</p>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Menu</th>
                    <th scope="col" className="text-right">
                      Harga Dasar
                    </th>
                    {editable && (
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
                        <td className="text-right font-mono">{formatRupiah(item.price)}</td>
                        {editable && (
                          <td className="text-right font-mono text-ink-muted">
                            {costOf.has(item.id) ? formatRupiah(costOf.get(item.id)!) : '—'}
                          </td>
                        )}
                        <td className="small text-ink-muted">
                          {attached.length ? attached.map(g => groupName.get(g)).join(', ') : '—'}
                        </td>
                        <td>
                          <span className={item.active ? 'tag tag-ok' : 'tag'}>{item.active ? 'Aktif' : 'Nonaktif'}</span>
                        </td>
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
            )}
          </section>
        )
      })}

      {editable && search.panel === 'tambah-kategori' && (
        <Drawer title="Tambah Kategori" closeHref={base}>
          <ActionForm action={addCategory} submit="Tambah Kategori" extra={<CancelLink href={base} />}>
            {hidden}
            <label className="block">
              Nama Kategori
              <input className="field" name="name" maxLength={40} autoFocus required />
              <span className="hint">Contoh: Makanan, Minuman, Camilan.</span>
            </label>
          </ActionForm>
        </Drawer>
      )}

      {editable && search.panel === 'tambah-menu' && categories.data.length > 0 && (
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

      {editingCategory && (
        <Drawer title={`Ubah Kategori ${editingCategory.name}`} closeHref={base}>
          <div className="space-y-8">
            <ActionForm action={updateCategory} submit="Simpan Nama" extra={<CancelLink href={base} />}>
              {hidden}
              <input type="hidden" name="category" value={editingCategory.id} />
              <label className="block">
                Nama Kategori
                <input className="field" name="name" defaultValue={editingCategory.name} maxLength={40} autoFocus required />
              </label>
            </ActionForm>

            <div className="space-y-3 border-t border-line pt-6">
              <h3 className="font-semibold">{editingCategory.active ? 'Nonaktifkan Kategori' : 'Aktifkan Kategori'}</h3>
              <p className="small text-ink-muted">
                {editingCategory.active
                  ? 'Kategori dan semua menunya tidak muncul di kasir. Menunya tidak ikut berubah dan bisa dipindah ke kategori lain.'
                  : 'Kategori dan menu aktif di dalamnya akan muncul lagi di kasir.'}
              </p>
              <ActionForm
                action={setCategoryActive}
                submit={editingCategory.active ? `Nonaktifkan ${editingCategory.name}` : `Aktifkan ${editingCategory.name}`}
                variant={editingCategory.active ? 'danger' : 'secondary'}
              >
                {hidden}
                <input type="hidden" name="category" value={editingCategory.id} />
                <input type="hidden" name="active" value={String(!editingCategory.active)} />
              </ActionForm>
            </div>
          </div>
        </Drawer>
      )}

      {deletingCategory && (
        <Confirm title={`Hapus Kategori ${deletingCategory.name}?`} closeHref={base}>
          <p className="text-ink-muted">Kategori kosong ini akan hilang. Tidak ada menu yang terpengaruh.</p>
          <ActionForm
            action={deleteCategory}
            submit={`Hapus ${deletingCategory.name}`}
            variant="danger-solid"
            extra={<CancelLink href={base} />}
          >
            {hidden}
            <input type="hidden" name="category" value={deletingCategory.id} />
          </ActionForm>
        </Confirm>
      )}
    </div>
  )
}
