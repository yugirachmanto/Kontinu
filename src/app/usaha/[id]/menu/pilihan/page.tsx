import { Pencil, Plus } from 'lucide-react'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { CancelLink, Drawer } from '@/components/overlay'
import { formatAmount, formatRupiah, selectionRule } from '@/lib/menu'
import { requireAnyPermission } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'
import { addGroup, addOption, setGroupActive, setOptionActive, updateGroup, updateOption } from './actions'

type Search = { panel?: string; grup?: string; opsi?: string }

const kindName = { grup: 'Grup', pilihan: 'Pilihan' } as const

interface Group {
  id: string
  name: string
  min_select: number
  max_select: number
  active: boolean
}

interface Option {
  id: string
  group_id: string
  name: string
  extra_price: number
  active: boolean
}

export default async function ModifiersPage({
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
  const [groups, options, links, canEdit] = await Promise.all([
    supabase.from('modifier_groups').select('id, name, min_select, max_select, active').eq('business_id', id).order('name'),
    supabase
      .from('modifiers')
      .select('id, group_id, name, extra_price, active')
      .eq('business_id', id)
      .order('position')
      .order('name'),
    supabase.from('item_modifier_groups').select('group_id').eq('business_id', id),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_menu' }),
  ])
  if (groups.error || options.error || links.error) throw new Error('Data tidak bisa dimuat')

  // Hanya untuk tampilan; database yang menolak bila tidak berizin.
  const editable = canEdit.data === true
  const base = `/usaha/${id}/menu/pilihan`
  const allGroups = groups.data as Group[]
  const allOptions = options.data as Option[]
  const optionsIn = (groupId: string) => allOptions.filter(o => o.group_id === groupId)
  const usedBy = (groupId: string) => links.data.filter(l => l.group_id === groupId).length
  const hidden = <input type="hidden" name="business" value={id} />

  const editingGroup = editable ? allGroups.find(g => g.id === search.grup && !search.panel) : undefined
  const addingTo = editable && search.panel === 'tambah-pilihan' ? allGroups.find(g => g.id === search.grup) : undefined
  const editingOption = editable ? allOptions.find(o => o.id === search.opsi) : undefined

  const groupFields = (group?: Group) => (
    <>
      <label className="block">
        Nama Grup
        <input className="field" name="name" defaultValue={group?.name} maxLength={40} autoFocus={!group} required />
        <span className="hint">Contoh: Level pedas, Topping, Ukuran, Gula.</span>
      </label>
      <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4 rounded-md border border-line px-4 py-2">
        <span>
          Wajib Dipilih
          <span className="small block text-ink-muted">Kasir tidak bisa lanjut sebelum memilih minimal satu.</span>
        </span>
        <input type="checkbox" role="switch" name="required" defaultChecked={(group?.min_select ?? 0) > 0} className="switch" />
      </label>
      <label className="block">
        Paling Banyak Dipilih
        <input
          className="field w-32 font-mono"
          name="max"
          type="number"
          min={1}
          max={20}
          defaultValue={group?.max_select ?? 1}
          required
        />
        <span className="hint">Isi 1 bila hanya boleh satu, misalnya Level pedas. Isi lebih untuk Topping.</span>
      </label>
    </>
  )

  const optionFields = (option?: Option) => (
    <>
      <label className="block">
        Nama Pilihan
        <input className="field" name="name" defaultValue={option?.name} maxLength={40} autoFocus={!option} required />
      </label>
      <label className="block">
        Tambahan Harga
        <div className="relative mt-1">
          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-ink-muted">Rp</span>
          <input
            className="field mt-0 pl-10 font-mono"
            name="extra"
            inputMode="numeric"
            defaultValue={option && option.extra_price > 0 ? formatAmount(option.extra_price) : ''}
            placeholder="0"
          />
        </div>
        <span className="hint">Kosongkan bila tidak menambah harga.</span>
      </label>
    </>
  )

  const statusSection = (
    kind: 'grup' | 'pilihan',
    name: string,
    active: boolean,
    action: typeof setGroupActive,
    field: string,
    value: string,
  ) => (
    <div className="space-y-3 border-t border-line pt-6">
      <h3 className="font-semibold">{active ? `Nonaktifkan ${kindName[kind]}` : `Aktifkan ${kindName[kind]}`}</h3>
      <p className="small text-ink-muted">
        {active
          ? kind === 'grup'
            ? 'Grup tidak muncul di kasir untuk semua menu yang memakainya. Bisa diaktifkan lagi.'
            : 'Pilihan ini tidak muncul di kasir, misalnya saat bahannya habis. Bisa diaktifkan lagi.'
          : 'Akan muncul lagi di kasir.'}
      </p>
      <ActionForm action={action} submit={active ? `Nonaktifkan ${name}` : `Aktifkan ${name}`} variant={active ? 'danger' : 'secondary'}>
        {hidden}
        <input type="hidden" name={field} value={value} />
        <input type="hidden" name="active" value={String(!active)} />
      </ActionForm>
    </div>
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex-1">
          <h1 className="title">Pilihan Tambahan</h1>
          <p className="small mt-1 text-ink-muted">
            Grup pilihan seperti Level pedas atau Topping, lalu dipasang ke menu dari Daftar menu.
          </p>
        </div>
        {editable && (
          <Link href={`${base}?panel=tambah-grup`} scroll={false} className="btn btn-primary">
            <Plus className="size-4" />
            Tambah Grup
          </Link>
        )}
      </div>

      {!editable && (
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Anda hanya bisa melihat. Izin ubah menu diberikan pemilik usaha.
        </p>
      )}

      {allGroups.length === 0 && (
        <div className="card text-center">
          <p className="font-semibold">Belum Ada Grup Pilihan</p>
          <p className="small mt-1 text-ink-muted">
            Contoh: grup Level pedas berisi Tidak pedas, Sedang, Pedas; grup Topping berisi Keju (+Rp3.000), Telur (+Rp4.000).
          </p>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-2">
        {allGroups.map(group => {
          const inGroup = optionsIn(group.id)
          const used = usedBy(group.id)
          return (
            <section
              key={group.id}
              aria-labelledby={`grup-${group.id}`}
              className="self-start rounded-md border border-line bg-surface-200"
            >
              <div className="flex items-center gap-2 border-b border-line py-2 pr-2 pl-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 id={`grup-${group.id}`} className={`heading ${group.active ? '' : 'text-ink-muted'}`}>
                      {group.name}
                    </h2>
                    <span className="tag">{selectionRule(group.min_select, group.max_select)}</span>
                    {!group.active && <span className="tag">Nonaktif</span>}
                  </div>
                  <p className="small text-ink-muted">{used ? `Dipakai ${used} menu` : 'Belum dipakai menu mana pun'}</p>
                </div>
                {editable && (
                  <div className="flex gap-1">
                    <Link
                      href={`${base}?panel=tambah-pilihan&grup=${group.id}`}
                      scroll={false}
                      className="btn btn-ghost btn-icon tip tip-left"
                      aria-label={`Tambah pilihan di ${group.name}`}
                      data-tip="Tambah Pilihan"
                    >
                      <Plus className="size-4" />
                    </Link>
                    <Link
                      href={`${base}?grup=${group.id}`}
                      scroll={false}
                      className="btn btn-ghost btn-icon tip tip-left"
                      aria-label={`Ubah Grup ${group.name}`}
                      data-tip="Ubah Grup"
                    >
                      <Pencil className="size-4" />
                    </Link>
                  </div>
                )}
              </div>

              {inGroup.length === 0 ? (
                <p className="small px-4 py-4 text-ink-muted">Belum ada pilihan di grup ini.</p>
              ) : (
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">Pilihan</th>
                      <th scope="col" className="text-right">
                        Tambahan
                      </th>
                      <th scope="col">Status</th>
                      {editable && (
                        <th scope="col" className="w-px">
                          <span className="sr-only">Aksi</span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {inGroup.map(option => (
                      <tr key={option.id} className={option.active ? '' : 'text-ink-muted'}>
                        <td className="font-semibold">{option.name}</td>
                        <td className="text-right font-mono">
                          {option.extra_price > 0 ? `+${formatRupiah(option.extra_price)}` : '—'}
                        </td>
                        <td>
                          <span className={option.active ? 'tag tag-ok' : 'tag'}>{option.active ? 'Aktif' : 'Nonaktif'}</span>
                        </td>
                        {editable && (
                          <td className="text-right">
                            <Link
                              href={`${base}?opsi=${option.id}`}
                              scroll={false}
                              className="btn btn-ghost btn-icon tip tip-left"
                              aria-label={`Ubah Pilihan ${option.name}`}
                              data-tip="Ubah Pilihan"
                            >
                              <Pencil className="size-4" />
                            </Link>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          )
        })}
      </div>

      {editable && search.panel === 'tambah-grup' && (
        <Drawer title="Tambah Grup Pilihan" closeHref={base}>
          <ActionForm action={addGroup} submit="Tambah Grup" extra={<CancelLink href={base} />}>
            {hidden}
            {groupFields()}
          </ActionForm>
        </Drawer>
      )}

      {editingGroup && (
        <Drawer title={`Ubah Grup ${editingGroup.name}`} closeHref={base}>
          <div className="space-y-8">
            <ActionForm action={updateGroup} submit="Simpan Perubahan" extra={<CancelLink href={base} />}>
              {hidden}
              <input type="hidden" name="group" value={editingGroup.id} />
              {groupFields(editingGroup)}
            </ActionForm>
            {statusSection('grup', editingGroup.name, editingGroup.active, setGroupActive, 'group', editingGroup.id)}
          </div>
        </Drawer>
      )}

      {addingTo && (
        <Drawer title={`Tambah Pilihan di ${addingTo.name}`} closeHref={base}>
          <ActionForm action={addOption} submit="Tambah Pilihan" extra={<CancelLink href={base} />}>
            {hidden}
            <input type="hidden" name="group" value={addingTo.id} />
            {optionFields()}
          </ActionForm>
        </Drawer>
      )}

      {editingOption && (
        <Drawer title={`Ubah Pilihan ${editingOption.name}`} closeHref={base}>
          <div className="space-y-8">
            <ActionForm action={updateOption} submit="Simpan Perubahan" extra={<CancelLink href={base} />}>
              {hidden}
              <input type="hidden" name="option" value={editingOption.id} />
              {optionFields(editingOption)}
            </ActionForm>
            {statusSection('pilihan', editingOption.name, editingOption.active, setOptionActive, 'option', editingOption.id)}
          </div>
        </Drawer>
      )}
    </div>
  )
}
