import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { formatCutoff, timezoneName, type Timezone } from '@/lib/outlet'
import { requireUser } from '@/lib/supabase/server'
import { setOutletActive, updateOutlet } from '../actions'
import { OutletFields } from '../fields'

/** Tab Umum: identitas outlet dan statusnya. */
export default async function OutletGeneralPage({ params }: { params: Promise<{ id: string; outletId: string }> }) {
  const { id, outletId } = await params
  const { supabase, user } = await requireUser()
  const [{ data: outlet }, { data: me }] = await Promise.all([
    supabase
      .from('outlets')
      .select('id, code, name, timezone, day_cutoff_minutes, active')
      .eq('business_id', id)
      .eq('id', outletId)
      .maybeSingle(),
    supabase.from('memberships').select('role, active').eq('business_id', id).eq('user_id', user.id).maybeSingle(),
  ])
  if (!outlet) notFound()
  // Hanya untuk tampilan; database yang menolak bila bukan pemilik.
  const isOwner = me?.role === 'owner' && me.active
  const hidden = (
    <>
      <input type="hidden" name="business" value={id} />
      <input type="hidden" name="outlet" value={outlet.id} />
    </>
  )

  if (!isOwner) {
    return (
      <section className="card max-w-3xl">
        <h2 className="heading mb-4">Informasi outlet</h2>
        <dl className="grid gap-4 sm:grid-cols-2">
          {[
            ['Kode', <span key="c" className="font-mono">{outlet.code}</span>],
            ['Nama', outlet.name],
            ['Zona waktu', timezoneName[outlet.timezone as Timezone]],
            ['Jam ganti hari', <span key="t" className="font-mono">{formatCutoff(outlet.day_cutoff_minutes)}</span>],
          ].map(([term, value]) => (
            <div key={String(term)}>
              <dt className="caps">{term}</dt>
              <dd className="mt-1">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="small mt-6 text-ink-muted">Outlet diatur pemilik usaha.</p>
      </section>
    )
  }

  return (
    <div className="grid max-w-5xl gap-6 lg:grid-cols-[1fr_320px] lg:items-start">
      <section className="card">
        <h2 className="heading mb-4">Informasi outlet</h2>
        <ActionForm action={updateOutlet} submit="Simpan perubahan">
          {hidden}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <span className="block">Kode outlet</span>
              <p className="field flex items-center bg-surface-100 font-mono text-ink-muted">{outlet.code}</p>
              <span className="hint">Tidak bisa diubah karena dipakai di nomor struk.</span>
            </div>
            <OutletFields name={outlet.name} timezone={outlet.timezone as Timezone} cutoffMinutes={outlet.day_cutoff_minutes} />
          </div>
        </ActionForm>
      </section>

      <section className="card space-y-3">
        <h2 className="heading">Status outlet</h2>
        <p className="small text-ink-muted">
          {outlet.active
            ? 'Outlet nonaktif tidak bisa dipakai berjualan. Data penjualannya tetap tersimpan, dan bisa diaktifkan lagi.'
            : 'Outlet ini nonaktif. Aktifkan agar bisa dipakai berjualan lagi.'}
        </p>
        <ActionForm
          action={setOutletActive}
          submit={outlet.active ? `Nonaktifkan ${outlet.code}` : `Aktifkan ${outlet.code}`}
          variant={outlet.active ? 'danger' : 'secondary'}
        >
          {hidden}
          <input type="hidden" name="active" value={String(!outlet.active)} />
        </ActionForm>
      </section>
    </div>
  )
}
