import { Pencil, Plus, Trash2 } from 'lucide-react'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { Select } from '@/components/select'
import { CancelLink, Confirm, Drawer } from '@/components/overlay'
import { requireAnyPermission } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'
import { addArea, addTable, deleteArea, renameArea, setTableActive, updateTable } from './actions'

type Search = { panel?: string; meja?: string; area?: string; 'hapus-area'?: string; di?: string }

export default async function TablesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; outletId: string }>
  searchParams: Promise<Search>
}) {
  const { id, outletId } = await params
  const search = await searchParams
  const { supabase } = await requireUser()
  await requireAnyPermission(supabase, id, ['manage_tables'], `/usaha/${id}/outlet/${outletId}`)
  const [areas, tables, canManage] = await Promise.all([
    supabase.from('table_areas').select('id, name').eq('outlet_id', outletId).order('name'),
    supabase.from('dining_tables').select('id, name, area_id, active').eq('outlet_id', outletId).order('name'),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_tables' }),
  ])
  // Outlet sudah diperiksa di layout tab.
  if (areas.error || tables.error) throw new Error('Data tidak bisa dimuat')

  // Hanya untuk tampilan; database yang menolak bila tidak berizin.
  const editable = canManage.data === true
  const base = `/usaha/${id}/outlet/${outletId}/meja`
  const hidden = (
    <>
      <input type="hidden" name="business" value={id} />
      <input type="hidden" name="outlet" value={outletId} />
    </>
  )
  const activeCount = tables.data.filter(t => t.active).length
  const editingTable = editable ? tables.data.find(t => t.id === search.meja) : undefined
  const editingArea = editable ? areas.data.find(a => a.id === search.area) : undefined
  const deletingArea = editable ? areas.data.find(a => a.id === search['hapus-area']) : undefined
  const tablesIn = (areaId: string) => tables.data.filter(t => t.area_id === areaId)

  const areaSelect = (selected?: string) => (
    <Select
      label="Area"
      name="area"
      defaultValue={selected ?? areas.data[0]?.id}
      options={areas.data.map(a => ({ value: a.id, label: a.name }))}
    />
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <p className="small flex-1 text-ink-muted">
          {activeCount} meja aktif · {areas.data.length} area
        </p>
        {editable && (
          <div className="flex gap-2">
            <Link href={`${base}?panel=tambah-area`} scroll={false} className="btn">
              <Plus className="size-4" />
              Tambah Area
            </Link>
            {areas.data.length > 0 && (
              <Link href={`${base}?panel=tambah-meja`} scroll={false} className="btn btn-primary">
                <Plus className="size-4" />
                Tambah Meja
              </Link>
            )}
          </div>
        )}
      </div>

      {!editable && (
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Anda hanya bisa melihat. Izin atur meja diberikan pemilik usaha.
        </p>
      )}

      {areas.data.length === 0 && (
        <div className="card text-center">
          <p className="font-semibold">Belum Ada Area</p>
          <p className="small mt-1 text-ink-muted">Buat area dulu, misalnya Indoor, lalu tambahkan meja ke dalamnya.</p>
        </div>
      )}

      {areas.data.map(area => {
        const inArea = tablesIn(area.id)
        return (
          <section key={area.id} aria-labelledby={`area-${area.id}`} className="rounded-md border border-line bg-surface-200">
            <div className="flex items-center gap-2 border-b border-line py-2 pr-2 pl-4">
              <h2 id={`area-${area.id}`} className="heading">
                {area.name}
              </h2>
              <span className="tag">{inArea.length} meja</span>
              {editable && (
                <div className="ml-auto flex gap-1">
                  <Link
                    href={`${base}?area=${area.id}`}
                    scroll={false}
                    className="btn btn-ghost btn-icon tip tip-left"
                    aria-label={`Ganti label area ${area.name}`}
                    data-tip="Ganti Label"
                  >
                    <Pencil className="size-4" />
                  </Link>
                  {inArea.length === 0 && (
                    <Link
                      href={`${base}?hapus-area=${area.id}`}
                      scroll={false}
                      className="btn btn-ghost btn-icon tip tip-left text-error"
                      aria-label={`Hapus Area ${area.name}`}
                      data-tip="Hapus Area"
                    >
                      <Trash2 className="size-4" />
                    </Link>
                  )}
                </div>
              )}
            </div>

            {inArea.length === 0 ? (
              <div className="flex flex-wrap items-center gap-3 px-4 py-4">
                <p className="small flex-1 text-ink-muted">Belum ada meja di area ini.</p>
                {editable && (
                  <Link href={`${base}?panel=tambah-meja&di=${area.id}`} scroll={false} className="btn">
                    <Plus className="size-4" />
                    Tambah meja di {area.name}
                  </Link>
                )}
              </div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Meja</th>
                    <th scope="col">Status</th>
                    {editable && (
                      <th scope="col" className="w-px">
                        <span className="sr-only">Aksi</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {inArea.map(table => (
                    <tr key={table.id} className={table.active ? '' : 'text-ink-muted'}>
                      <td className="font-semibold">{table.name}</td>
                      <td>
                        <span className={table.active ? 'tag tag-ok' : 'tag'}>{table.active ? 'Aktif' : 'Nonaktif'}</span>
                      </td>
                      {editable && (
                        <td className="text-right">
                          <Link
                            href={`${base}?meja=${table.id}`}
                            scroll={false}
                            className="btn btn-ghost btn-icon tip tip-left"
                            aria-label={`Ubah Meja ${table.name}`}
                            data-tip="Ubah Meja"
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

      {editable && search.panel === 'tambah-meja' && areas.data.length > 0 && (
        <Drawer title="Tambah Meja" closeHref={base}>
          <ActionForm action={addTable} submit="Tambah Meja" extra={<CancelLink href={base} />}>
            {hidden}
            <label className="block">
              Nama Meja
              <input className="field" name="name" maxLength={40} autoFocus required />
              <span className="hint">Contoh: A1, Teras 3. Harus berbeda dari meja lain di outlet ini.</span>
            </label>
            {areaSelect(search.di)}
          </ActionForm>
        </Drawer>
      )}

      {editable && search.panel === 'tambah-area' && (
        <Drawer title="Tambah Area" closeHref={base}>
          <ActionForm action={addArea} submit="Tambah Area" extra={<CancelLink href={base} />}>
            {hidden}
            <label className="block">
              Label Area
              <input className="field" name="name" maxLength={40} autoFocus required />
              <span className="hint">Contoh: Lantai 2, Smoking, VIP.</span>
            </label>
          </ActionForm>
        </Drawer>
      )}

      {editingTable && (
        <Drawer title={`Ubah Meja ${editingTable.name}`} closeHref={base}>
          <div className="space-y-8">
            <ActionForm action={updateTable} submit="Simpan Perubahan" extra={<CancelLink href={base} />}>
              {hidden}
              <input type="hidden" name="table" value={editingTable.id} />
              <label className="block">
                Nama Meja
                <input className="field" name="name" defaultValue={editingTable.name} maxLength={40} required />
              </label>
              {areaSelect(editingTable.area_id)}
            </ActionForm>

            <div className="space-y-3 border-t border-line pt-6">
              <h3 className="font-semibold">{editingTable.active ? 'Nonaktifkan Meja' : 'Aktifkan Meja'}</h3>
              <p className="small text-ink-muted">
                {editingTable.active
                  ? 'Meja nonaktif tidak muncul saat membuat pesanan. Bisa diaktifkan lagi kapan saja.'
                  : 'Meja akan muncul lagi saat membuat pesanan.'}
              </p>
              <ActionForm
                action={setTableActive}
                submit={editingTable.active ? `Nonaktifkan ${editingTable.name}` : `Aktifkan ${editingTable.name}`}
                variant={editingTable.active ? 'danger' : 'secondary'}
              >
                {hidden}
                <input type="hidden" name="table" value={editingTable.id} />
                <input type="hidden" name="active" value={String(!editingTable.active)} />
              </ActionForm>
            </div>
          </div>
        </Drawer>
      )}

      {editingArea && (
        <Drawer title={`Ganti Label ${editingArea.name}`} closeHref={base}>
          <ActionForm action={renameArea} submit="Simpan Label" extra={<CancelLink href={base} />}>
            {hidden}
            <input type="hidden" name="area" value={editingArea.id} />
            <label className="block">
              Label Area
              <input className="field" name="name" defaultValue={editingArea.name} maxLength={40} autoFocus required />
            </label>
          </ActionForm>
        </Drawer>
      )}

      {deletingArea && (
        <Confirm title={`Hapus Area ${deletingArea.name}?`} closeHref={base}>
          <p className="text-ink-muted">
            Area kosong ini akan hilang dari outlet ini. Meja tidak terpengaruh karena area ini tidak berisi meja.
          </p>
          <ActionForm
            action={deleteArea}
            submit={`Hapus ${deletingArea.name}`}
            variant="danger-solid"
            extra={<CancelLink href={base} />}
          >
            {hidden}
            <input type="hidden" name="area" value={deletingArea.id} />
          </ActionForm>
        </Confirm>
      )}
    </div>
  )
}
