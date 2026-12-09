import { Pencil, Plus } from 'lucide-react'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { CancelLink, Drawer } from '@/components/overlay'
import { requireAnyPermission } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'
import { addType, renameType, setTypeActive } from './actions'

type Search = { panel?: string; jenis?: string }

interface ComplimentType {
  id: string
  name: string
  active: boolean
}

export default async function ComplimentTypesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Search>
}) {
  const { id } = await params
  const search = await searchParams
  const { supabase } = await requireUser()
  await requireAnyPermission(supabase, id, ['manage_charges'])
  const [types, canEdit] = await Promise.all([
    supabase.from('compliment_types').select('id, name, active').eq('business_id', id).order('name'),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_charges' }),
  ])
  if (types.error) throw new Error('Data tidak bisa dimuat')

  // Hanya untuk tampilan; database yang menolak bila tidak berizin.
  const editable = canEdit.data === true
  const base = `/usaha/${id}/compliment`
  const all = types.data as ComplimentType[]
  const editing = editable ? all.find(t => t.id === search.jenis) : undefined
  const hidden = <input type="hidden" name="business" value={id} />

  const nameField = (t?: ComplimentType) => (
    <label className="block">
      Nama Jenis
      <input
        className="field"
        name="name"
        defaultValue={t?.name}
        maxLength={40}
        autoFocus
        required
        placeholder={t ? undefined : 'Misalnya Owner Compliment'}
      />
      <span className="hint">Dipilih kasir saat memberi compliment, dan muncul di laporan.</span>
    </label>
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex-1">
          <h1 className="title">Jenis Compliment</h1>
          <p className="small mt-1 text-ink-muted">
            Menu yang diberikan gratis. Tidak ditagih, tidak kena pajak dan service; biayanya dicatat dari HPP menu.
          </p>
        </div>
        {editable && (
          <Link href={`${base}?panel=tambah`} scroll={false} className="btn btn-primary">
            <Plus className="size-4" />
            Tambah Jenis
          </Link>
        )}
      </div>

      {!editable && (
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Anda hanya bisa melihat. Izin atur pajak &amp; service diberikan pemilik usaha.
        </p>
      )}

      <div className="rounded-md border border-line bg-surface-200">
        {all.length === 0 ? (
          <p className="small px-4 py-4 text-ink-muted">Belum ada jenis compliment.</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Jenis</th>
                <th scope="col">Status</th>
                {editable && (
                  <th scope="col" className="w-px">
                    <span className="sr-only">Aksi</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {all.map(type => (
                <tr key={type.id} className={type.active ? '' : 'text-ink-muted'}>
                  <td className="font-semibold">{type.name}</td>
                  <td>
                    <span className={type.active ? 'tag tag-ok' : 'tag'}>{type.active ? 'Aktif' : 'Nonaktif'}</span>
                  </td>
                  {editable && (
                    <td className="text-right">
                      <Link
                        href={`${base}?jenis=${type.id}`}
                        scroll={false}
                        className="btn btn-ghost btn-icon tip tip-left"
                        aria-label={`Ubah jenis ${type.name}`}
                        data-tip="Ubah Jenis"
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
      </div>

      <p className="small text-ink-muted">
        Memberi compliment perlu izin Beri Compliment atau PIN penyetuju. Jenis yang sudah dipakai tidak bisa dihapus agar
        laporan tetap utuh; nonaktifkan bila tidak dipakai lagi.
      </p>

      {editable && search.panel === 'tambah' && (
        <Drawer title="Tambah Jenis" closeHref={base}>
          <ActionForm action={addType} submit="Tambah Jenis" extra={<CancelLink href={base} />}>
            {hidden}
            {nameField()}
          </ActionForm>
        </Drawer>
      )}

      {editing && (
        <Drawer title={`Ubah ${editing.name}`} closeHref={base}>
          <div className="space-y-8">
            <ActionForm action={renameType} submit="Simpan Nama" extra={<CancelLink href={base} />}>
              {hidden}
              <input type="hidden" name="type" value={editing.id} />
              {nameField(editing)}
            </ActionForm>

            <div className="space-y-3 border-t border-line pt-6">
              <h3 className="font-semibold">{editing.active ? 'Nonaktifkan Jenis' : 'Aktifkan Jenis'}</h3>
              <p className="small text-ink-muted">
                {editing.active
                  ? 'Kasir tidak bisa memilih jenis ini lagi. Compliment yang sudah tercatat tidak berubah.'
                  : 'Kasir bisa memilih jenis ini lagi.'}
              </p>
              <ActionForm
                action={setTypeActive}
                submit={editing.active ? `Nonaktifkan ${editing.name}` : `Aktifkan ${editing.name}`}
                variant={editing.active ? 'danger' : 'secondary'}
              >
                {hidden}
                <input type="hidden" name="type" value={editing.id} />
                <input type="hidden" name="active" value={String(!editing.active)} />
              </ActionForm>
            </div>
          </div>
        </Drawer>
      )}
    </div>
  )
}
