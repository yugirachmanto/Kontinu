import { ArrowDown, ArrowUp, Pencil, Plus } from 'lucide-react'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { CancelLink, Drawer } from '@/components/overlay'
import { Select } from '@/components/select'
import { requireAnyPermission } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'
import { addStation, moveStationButton, renameStation, saveCategoryStations, setStationActive } from './actions'

type Search = { panel?: string; stall?: string }

interface Station {
  id: string
  name: string
  position: number
  active: boolean
}

/**
 * Stall outlet (Tahap K1): tempat CO dicetak. Satu kiriman ke dapur menjadi satu tiket per stall
 * yang punya item. Stall hanya tempat cetak; tidak ada laporan penjualan per stall.
 */
export default async function StationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; outletId: string }>
  searchParams: Promise<Search>
}) {
  const { id, outletId } = await params
  const search = await searchParams
  const { supabase } = await requireUser()
  await requireAnyPermission(supabase, id, ['manage_menu'], `/usaha/${id}/outlet/${outletId}`)
  const [stations, categories, mapping, canManage] = await Promise.all([
    supabase.from('stations').select('id, name, position, active').eq('outlet_id', outletId).order('position').order('name'),
    supabase.from('menu_categories').select('id, name, active').eq('business_id', id).order('position').order('name'),
    supabase.from('outlet_category_stations').select('category_id, station_id').eq('outlet_id', outletId),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_menu' }),
  ])
  if (stations.error || categories.error || mapping.error) throw new Error('Data tidak bisa dimuat')

  // Hanya untuk tampilan; database yang menolak bila tidak berizin.
  const editable = canManage.data === true
  const base = `/usaha/${id}/outlet/${outletId}/stall`
  const all = stations.data as Station[]
  const active = all.filter(s => s.active)
  const first = active[0]
  const stationOf = new Map(mapping.data.map(m => [m.category_id as string, m.station_id as string]))
  const usedBy = (stationId: string) => categories.data.filter(c => c.active && stationOf.get(c.id) === stationId)
  const editing = editable ? all.find(s => s.id === search.stall) : undefined
  const hidden = (
    <>
      <input type="hidden" name="business" value={id} />
      <input type="hidden" name="outlet" value={outletId} />
    </>
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <p className="small flex-1 text-ink-muted">
          {active.length} stall aktif. Kertas CO keluar di stall masing-masing: satu kiriman menjadi satu tiket per stall yang punya item.
        </p>
        {editable && (
          <Link href={`${base}?panel=tambah`} scroll={false} className="btn btn-primary">
            <Plus className="size-4" />
            Tambah Stall
          </Link>
        )}
      </div>

      {!editable && (
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Anda hanya bisa melihat. Izin ubah menu diberikan pemilik usaha.
        </p>
      )}

      <section aria-labelledby="daftar-stall" className="rounded-md border border-line bg-surface-200">
        <h2 id="daftar-stall" className="heading border-b border-line px-4 py-2">
          Stall
        </h2>
        <ul className="divide-y divide-line">
          {all.map((s, i) => {
            const used = usedBy(s.id)
            return (
              <li key={s.id} className={`flex items-center gap-2 py-2 pr-2 pl-4 ${s.active ? '' : 'text-ink-muted'}`}>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{s.name}</span>
                    {s.id === first?.id && <span className="tag tag-ok">Stall Pertama</span>}
                    {!s.active && <span className="tag">Nonaktif</span>}
                  </p>
                  <p className="small text-ink-muted">
                    {used.length
                      ? used.map(c => c.name).join(', ')
                      : s.id === first?.id
                        ? 'Menerima menu yang belum punya stall'
                        : 'Belum ada kategori'}
                  </p>
                </div>
                {editable && (
                  <div className="flex shrink-0 gap-1">
                    {all.length > 1 &&
                      (['up', 'down'] as const).map(direction => {
                        const disabled = direction === 'up' ? i === 0 : i === all.length - 1
                        const label = direction === 'up' ? 'Naikkan' : 'Turunkan'
                        return (
                          <form key={direction} action={moveStationButton}>
                            {hidden}
                            <input type="hidden" name="station" value={s.id} />
                            <input type="hidden" name="direction" value={direction} />
                            <button
                              type="submit"
                              className="btn btn-ghost btn-icon tip tip-left"
                              disabled={disabled}
                              aria-label={`${label} ${s.name}`}
                              data-tip={label}
                            >
                              {direction === 'up' ? <ArrowUp className="size-4" /> : <ArrowDown className="size-4" />}
                            </button>
                          </form>
                        )
                      })}
                    <Link
                      href={`${base}?stall=${s.id}`}
                      scroll={false}
                      className="btn btn-ghost btn-icon tip tip-left"
                      aria-label={`Ubah Stall ${s.name}`}
                      data-tip="Ubah Stall"
                    >
                      <Pencil className="size-4" />
                    </Link>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </section>

      <section aria-labelledby="kategori-stall" className="card space-y-4">
        <div>
          <h2 id="kategori-stall" className="heading">
            Stall per Kategori
          </h2>
          <p className="small mt-1 text-ink-muted">
            Menu ikut stall kategorinya. Menu tertentu bisa dikecualikan lewat Daftar Menu, Ubah Menu. Kategori tanpa stall dicetak di{' '}
            {first ? first.name : 'stall pertama'}.
          </p>
        </div>
        {categories.data.length === 0 ? (
          <p className="small text-ink-muted">Belum ada kategori menu.</p>
        ) : (
          <ActionForm action={saveCategoryStations} submit="Simpan Stall Kategori" primary={editable}>
            {hidden}
            <div className="grid gap-4 sm:grid-cols-2">
              {categories.data.map(c => {
                const current = stationOf.get(c.id)
                // Stall nonaktif yang masih tercatat tetap ditampilkan agar bisa dipindah.
                const options = all.filter(s => s.active || s.id === current)
                return (
                  <div key={c.id}>
                    <input type="hidden" name="category" value={c.id} />
                    <Select
                      label={c.active ? c.name : `${c.name} (Nonaktif)`}
                      name={`station:${c.id}`}
                      defaultValue={current ?? ''}
                      options={[
                        { value: '', label: `Ikut Stall Pertama${first ? ` (${first.name})` : ''}` },
                        ...options.map(s => ({ value: s.id, label: s.active ? s.name : `${s.name} (Nonaktif)` })),
                      ]}
                    />
                  </div>
                )
              })}
            </div>
          </ActionForm>
        )}
      </section>

      {editable && search.panel === 'tambah' && (
        <Drawer title="Tambah Stall" closeHref={base}>
          <ActionForm action={addStation} submit="Tambah Stall" extra={<CancelLink href={base} />}>
            {hidden}
            <label className="block">
              Nama Stall
              <input className="field" name="name" maxLength={40} autoFocus required />
              <span className="hint">Contoh: Bar, Ramen, Grill. Harus berbeda dari stall lain di outlet ini.</span>
            </label>
          </ActionForm>
        </Drawer>
      )}

      {editing && (
        <Drawer title={`Ubah Stall ${editing.name}`} closeHref={base}>
          <div className="space-y-8">
            <ActionForm action={renameStation} submit="Simpan Nama" extra={<CancelLink href={base} />}>
              {hidden}
              <input type="hidden" name="station" value={editing.id} />
              <label className="block">
                Nama Stall
                <input className="field" name="name" defaultValue={editing.name} maxLength={40} required />
              </label>
            </ActionForm>

            <div className="space-y-3 border-t border-line pt-6">
              <h3 className="font-semibold">{editing.active ? 'Nonaktifkan Stall' : 'Aktifkan Stall'}</h3>
              <p className="small text-ink-muted">
                {editing.active
                  ? active.length === 1
                    ? 'Ini satu-satunya stall aktif di outlet ini, jadi tidak bisa dinonaktifkan. Tambah stall lain dulu bila ingin menggantinya.'
                    : usedBy(editing.id).length
                      ? `Masih dipakai kategori ${usedBy(editing.id)
                          .map(c => c.name)
                          .join(', ')}. Pindahkan kategorinya ke stall lain dulu di Stall per Kategori.`
                      : 'Menu yang dikecualikan ke stall ini ikut stall kategorinya lagi. Tiket lama tidak berubah.'
                  : 'Stall akan bisa dipilih lagi untuk kategori dan menu.'}
              </p>
              {!(editing.active && (active.length === 1 || usedBy(editing.id).length > 0)) && (
                <ActionForm
                  action={setStationActive}
                  submit={editing.active ? `Nonaktifkan ${editing.name}` : `Aktifkan ${editing.name}`}
                  variant={editing.active ? 'danger' : 'secondary'}
                >
                  {hidden}
                  <input type="hidden" name="station" value={editing.id} />
                  <input type="hidden" name="active" value={String(!editing.active)} />
                </ActionForm>
              )}
            </div>
          </div>
        </Drawer>
      )}
    </div>
  )
}
