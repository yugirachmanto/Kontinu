import { ChevronRight, Plus } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { CancelLink, Drawer } from '@/components/overlay'
import { formatCutoff, timezoneName, type Timezone } from '@/lib/outlet'
import { outletPermissions, requireAnyPermission } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'
import { addOutlet } from './actions'
import { OutletFields } from './fields'

export default async function OutletsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ panel?: string }>
}) {
  const { id } = await params
  const search = await searchParams
  const { supabase, user } = await requireUser()
  await requireAnyPermission(supabase, id, outletPermissions)
  const [outlets, tables, me] = await Promise.all([
    supabase
      .from('outlets')
      .select('id, code, name, timezone, day_cutoff_minutes, active')
      .eq('business_id', id)
      .order('active', { ascending: false })
      .order('code'),
    supabase.from('dining_tables').select('outlet_id').eq('business_id', id).eq('active', true),
    supabase.from('memberships').select('role, active').eq('business_id', id).eq('user_id', user.id).maybeSingle(),
  ])
  if (outlets.error) throw new Error('Data tidak bisa dimuat')
  if (!me.data) notFound()
  // Hanya untuk tampilan; database yang menolak bila bukan pemilik.
  const isOwner = me.data.role === 'owner' && me.data.active

  const base = `/usaha/${id}/outlet`
  const activeCount = outlets.data.filter(o => o.active).length
  const tableCount = (outletId: string) => tables.data?.filter(t => t.outlet_id === outletId).length ?? 0

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="title">Outlet</h1>
          <p className="small mt-1 text-ink-muted">
            {outlets.data.length} outlet · {activeCount} aktif · pilih outlet untuk mengatur detail dan mejanya
          </p>
        </div>
        {isOwner && (
          <Link href={`${base}?panel=tambah`} scroll={false} className="btn btn-primary">
            <Plus className="size-4" />
            Tambah Outlet
          </Link>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border border-line bg-surface-200">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Kode</th>
              <th scope="col">Nama</th>
              <th scope="col">Zona Waktu</th>
              <th scope="col">Ganti Hari</th>
              <th scope="col">Meja Aktif</th>
              <th scope="col">Status</th>
              <th scope="col" className="w-px">
                <span className="sr-only">Buka</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {outlets.data.map(outlet => (
              // Seluruh baris bisa diklik lewat tautan di kolom nama yang membentang ke seluruh baris.
              <tr key={outlet.id} className={`relative cursor-pointer ${outlet.active ? '' : 'text-ink-muted'}`}>
                <td className="font-mono">{outlet.code}</td>
                <td className="font-semibold">
                  <Link
                    href={`${base}/${outlet.id}`}
                    className="after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-brand"
                  >
                    {outlet.name}
                  </Link>
                </td>
                <td>{timezoneName[outlet.timezone as Timezone]}</td>
                <td className="font-mono">{formatCutoff(outlet.day_cutoff_minutes)}</td>
                <td className="font-mono">{tableCount(outlet.id)}</td>
                <td>
                  <span className={outlet.active ? 'tag tag-ok' : 'tag'}>{outlet.active ? 'Aktif' : 'Nonaktif'}</span>
                </td>
                <td className="text-ink-muted">
                  <ChevronRight className="size-4" aria-hidden="true" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {isOwner && search.panel === 'tambah' && (
        <Drawer title="Tambah Outlet" closeHref={base}>
          <ActionForm action={addOutlet} submit="Tambah Outlet" extra={<CancelLink href={base} />}>
            <input type="hidden" name="business" value={id} />
            <label className="block">
              Kode Outlet
              <input
                className="field font-mono uppercase"
                name="code"
                minLength={2}
                maxLength={8}
                pattern="[A-Za-z0-9]{2,8}"
                autoCapitalize="characters"
                autoFocus
                required
              />
              <span className="hint">2–8 huruf atau angka, muncul di nomor struk. Tidak bisa diubah nanti.</span>
            </label>
            <OutletFields />
          </ActionForm>
        </Drawer>
      )}
    </div>
  )
}
