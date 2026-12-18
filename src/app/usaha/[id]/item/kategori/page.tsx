import { Pencil, Plus } from 'lucide-react'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { CancelLink, Drawer } from '@/components/overlay'
import { PageTitle } from '@/components/page-title'
import { Select } from '@/components/select'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'
import { ItemTabs } from '../item-tabs'
import { addCategory, updateCategory } from './actions'

type Search = { panel?: string; induk?: string; kategori?: string }

interface Category {
  id: string
  parent_id: string | null
  name: string
  inventory_account_id: string | null
  active: boolean
}

/** Kategori item (tahap I1). Akun persediaan dipasang di kategori; item dan subkategori mewarisinya. */
export default async function ItemCategoriesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const { id } = await params
  const search = await searchParams
  const { supabase } = await requireUser()
  const { canEdit } = await requireInventory(supabase, id)
  const [categories, accounts, items] = await Promise.all([
    supabase
      .from('item_categories')
      .select('id, parent_id, name, inventory_account_id, active')
      .eq('business_id', id)
      .order('active', { ascending: false })
      .order('position')
      .order('name'),
    supabase
      .from('coa_accounts')
      .select('id, code, name')
      .eq('business_id', id)
      .eq('account_type', 'asset')
      .eq('is_header', false)
      .eq('active', true)
      .order('code'),
    supabase.from('items').select('category_id, subcategory_id').eq('business_id', id).eq('active', true),
  ])
  if (categories.error || accounts.error || items.error) throw new Error('Data tidak bisa dimuat')

  const base = `/usaha/${id}/item/kategori`
  const all = categories.data as Category[]
  const tops = all.filter(c => !c.parent_id)
  const subsOf = (parent: string) => all.filter(c => c.parent_id === parent)
  const accountName = new Map(accounts.data.map(a => [a.id, `${a.code} ${a.name}`]))
  const count = new Map<string, number>()
  for (const i of items.data) {
    count.set(i.category_id, (count.get(i.category_id) ?? 0) + 1)
    if (i.subcategory_id) count.set(i.subcategory_id, (count.get(i.subcategory_id) ?? 0) + 1)
  }
  // Akun persediaan (1.3) di atas, akun aset lain di bawahnya.
  const accountOptions = [
    { value: '', label: 'Belum Dipilih', hint: 'Diisi saat Bagan Akun disusun (tahap Accounting)' },
    ...[...accounts.data]
      .sort((a, b) => Number(!a.code.startsWith('1.3.')) - Number(!b.code.startsWith('1.3.')) || a.code.localeCompare(b.code))
      .map(a => ({ value: a.id, label: a.name, hint: a.code })),
  ]
  const parentForNew = canEdit && search.panel === 'tambah' ? tops.find(c => c.id === search.induk) : undefined
  const adding = canEdit && search.panel === 'tambah'
  const editing = canEdit ? all.find(c => c.id === search.kategori) : undefined
  const editingParent = editing?.parent_id ? all.find(c => c.id === editing.parent_id) : undefined
  const hidden = <input type="hidden" name="business" value={id} />

  const editLink = (c: Category, label: string) =>
    canEdit && (
      <Link
        href={`${base}?kategori=${c.id}`}
        scroll={false}
        className="btn btn-ghost btn-icon tip tip-left"
        aria-label={`Ubah ${c.name}`}
        data-tip={label}
      >
        <Pencil className="size-4" />
      </Link>
    )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex-1">
          <PageTitle title="Item Master">
            Kategori mengelompokkan item dan menentukan akun persediaannya di Bagan Akun. Subkategori hanya untuk pengelompokan; akunnya ikut
            kategori.
          </PageTitle>
        </div>
        {canEdit && (
          <Link href={`${base}?panel=tambah`} scroll={false} className="btn btn-primary">
            <Plus className="size-4" />
            Tambah Kategori
          </Link>
        )}
      </div>
      <ItemTabs business={id} canEdit={canEdit} />

      <div className="space-y-3">
        {tops.map(cat => (
          <section key={cat.id} className={`rounded-md border border-line bg-surface-200 ${cat.active ? '' : 'opacity-70'}`}>
            <div className="flex items-start gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <h2 className="font-semibold">
                  {cat.name}
                  {!cat.active && <span className="tag ml-2">Nonaktif</span>}
                </h2>
                <p className="small text-ink-muted">
                  {cat.inventory_account_id ? (
                    <>
                      Akun Persediaan: <span className="font-mono">{accountName.get(cat.inventory_account_id) ?? 'Akun nonaktif'}</span>
                    </>
                  ) : (
                    'Akun persediaan belum dipilih'
                  )}
                  {' · '}
                  {count.get(cat.id) ?? 0} item aktif
                </p>
              </div>
              {canEdit && (
                <Link
                  href={`${base}?panel=tambah&induk=${cat.id}`}
                  scroll={false}
                  className="btn btn-ghost btn-icon tip tip-left"
                  aria-label={`Tambah subkategori ${cat.name}`}
                  data-tip="Tambah Subkategori"
                >
                  <Plus className="size-4" />
                </Link>
              )}
              {editLink(cat, 'Ubah Kategori')}
            </div>
            {subsOf(cat.id).length > 0 && (
              <ul className="divide-y divide-line border-t border-line">
                {subsOf(cat.id).map(sub => (
                  <li key={sub.id} className={`flex items-center gap-3 py-2 pr-4 pl-8 ${sub.active ? '' : 'text-ink-muted'}`}>
                    <span className="flex-1">
                      {sub.name}
                      {!sub.active && <span className="tag ml-2">Nonaktif</span>}
                    </span>
                    <span className="small font-mono text-ink-muted">{count.get(sub.id) ?? 0} item</span>
                    {editLink(sub, 'Ubah Subkategori')}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>

      {adding && (
        <Drawer title={parentForNew ? `Tambah Subkategori ${parentForNew.name}` : 'Tambah Kategori'} closeHref={base}>
          <ActionForm action={addCategory} submit={parentForNew ? 'Tambah Subkategori' : 'Tambah Kategori'} extra={<CancelLink href={base} />}>
            {hidden}
            {parentForNew && <input type="hidden" name="parent" value={parentForNew.id} />}
            <label className="block">
              {parentForNew ? 'Nama Subkategori' : 'Nama Kategori'}
              <input
                className="field"
                name="name"
                maxLength={40}
                autoFocus
                required
                placeholder={parentForNew ? 'Misalnya Beras & Tepung' : 'Misalnya Bahan Kering'}
              />
            </label>
            {!parentForNew && (
              <Select
                label="Akun Persediaan"
                name="account"
                defaultValue=""
                options={accountOptions}
                help="Item di kategori ini dicatat ke akun ini saat stok bertambah atau dipakai."
              />
            )}
          </ActionForm>
        </Drawer>
      )}

      {editing && (
        <Drawer title={`Ubah ${editing.name}`} closeHref={base}>
          <ActionForm action={updateCategory} submit="Simpan Perubahan" extra={<CancelLink href={base} />}>
            {hidden}
            <input type="hidden" name="category" value={editing.id} />
            {editingParent && <p className="small text-ink-muted">Subkategori dari {editingParent.name}</p>}
            <label className="block">
              Nama
              <input className="field" name="name" defaultValue={editing.name} maxLength={40} autoFocus required />
            </label>
            {!editing.parent_id && (
              <Select
                label="Akun Persediaan"
                name="account"
                defaultValue={editing.inventory_account_id ?? ''}
                options={accountOptions}
                help="Berlaku untuk semua item di kategori ini yang tidak punya akun sendiri."
              />
            )}
            <label className="flex cursor-pointer items-center gap-3">
              <input type="checkbox" name="active" defaultChecked={editing.active} className="check" />
              Aktif
            </label>
            <p className="small text-ink-muted">Yang masih dipakai item aktif tidak bisa dinonaktifkan.</p>
          </ActionForm>
        </Drawer>
      )}
    </div>
  )
}
