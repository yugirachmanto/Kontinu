import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { Select } from '@/components/select'
import { formatCutoff, handoverPhotoModes, timezoneName, type HandoverPhoto, type Timezone } from '@/lib/outlet'
import { requireUser } from '@/lib/supabase/server'
import { setHandoverPhoto, setOutletActive, updateOutlet } from '../actions'
import { OutletFields } from '../fields'

/** Tab Umum: identitas outlet dan statusnya. */
export default async function OutletGeneralPage({ params }: { params: Promise<{ id: string; outletId: string }> }) {
  const { id, outletId } = await params
  const { supabase, user } = await requireUser()
  const [{ data: outlet }, { data: me }, photo] = await Promise.all([
    supabase
      .from('outlets')
      .select('id, code, name, timezone, day_cutoff_minutes, active')
      .eq('business_id', id)
      .eq('id', outletId)
      .maybeSingle(),
    supabase.from('memberships').select('role, active').eq('business_id', id).eq('user_id', user.id).maybeSingle(),
    // Terpisah: bila kolomnya belum ada di database, pengaturan foto disembunyikan saja.
    supabase.from('outlets').select('handover_photo').eq('id', outletId).maybeSingle(),
  ])
  if (!outlet) notFound()
  const handover = photo.error ? null : ((photo.data?.handover_photo as HandoverPhoto | undefined) ?? 'optional')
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
        <h2 className="heading mb-4">Informasi Outlet</h2>
        <dl className="grid gap-4 sm:grid-cols-2">
          {[
            ['Kode', <span key="c" className="font-mono">{outlet.code}</span>],
            ['Nama', outlet.name],
            ['Zona Waktu', timezoneName[outlet.timezone as Timezone]],
            ['Jam Ganti Hari', <span key="t" className="font-mono">{formatCutoff(outlet.day_cutoff_minutes)}</span>],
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
        <h2 className="heading mb-4">Informasi Outlet</h2>
        <ActionForm action={updateOutlet} submit="Simpan Perubahan">
          {hidden}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <span className="block">Kode Outlet</span>
              <p className="field flex items-center bg-surface-100 font-mono text-ink-muted">{outlet.code}</p>
              <span className="hint">Tidak bisa diubah karena dipakai di nomor struk.</span>
            </div>
            <OutletFields name={outlet.name} timezone={outlet.timezone as Timezone} cutoffMinutes={outlet.day_cutoff_minutes} />
          </div>
        </ActionForm>
      </section>

      {handover && (
        <section className="card space-y-3 lg:col-start-1">
          <h2 className="heading">Foto Serah Terima Uang</h2>
          <p className="small text-ink-muted">Saat Settlement, PIC memotret uang yang diserahkan. Foto hanya bisa dilihat pemilik, manager, dan yang boleh Settlement di outlet ini.</p>
          <ActionForm action={setHandoverPhoto} submit="Simpan Aturan">
            {hidden}
            <Select
              label="Aturan"
              name="handover_photo"
              defaultValue={handover}
              options={handoverPhotoModes.map(m => ({ value: m.value, label: m.label, hint: m.hint }))}
            />
          </ActionForm>
        </section>
      )}

      <section className="card space-y-3 lg:col-start-2 lg:row-start-1">
        <h2 className="heading">Status Outlet</h2>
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
