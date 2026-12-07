import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import type { Timezone } from '@/lib/outlet'
import { requireUser } from '@/lib/supabase/server'
import { setOutletActive, updateOutlet } from '../actions'
import { OutletFields } from '../fields'

export default async function OutletPage({ params }: { params: Promise<{ id: string; outletId: string }> }) {
  const { id, outletId } = await params
  const { supabase } = await requireUser()
  const { data: outlet } = await supabase
    .from('outlets')
    .select('id, code, name, timezone, day_cutoff_minutes, active')
    .eq('business_id', id)
    .eq('id', outletId)
    .maybeSingle()
  if (!outlet) notFound()

  return (
    <main className="page space-y-4">
      <Link href={`/usaha/${id}/outlet`} className="btn">
        Kembali
      </Link>
      <h1 className="text-2xl font-bold">
        Ubah outlet <span className="font-mono">{outlet.code}</span>
      </h1>

      <section className="card">
        <ActionForm action={updateOutlet} submit="Simpan perubahan">
          <input type="hidden" name="business" value={id} />
          <input type="hidden" name="outlet" value={outlet.id} />
          <OutletFields
            name={outlet.name}
            timezone={outlet.timezone as Timezone}
            cutoffMinutes={outlet.day_cutoff_minutes}
          />
        </ActionForm>
      </section>

      <section className="card space-y-2">
        <h2 className="text-lg font-semibold">{outlet.active ? 'Nonaktifkan outlet' : 'Aktifkan outlet'}</h2>
        <p className="text-ink-muted">
          {outlet.active
            ? 'Outlet nonaktif tidak bisa dipakai berjualan. Data penjualannya tetap tersimpan.'
            : 'Outlet akan bisa dipakai berjualan lagi.'}
        </p>
        <ActionForm
          action={setOutletActive}
          submit={outlet.active ? `Nonaktifkan ${outlet.code}` : `Aktifkan ${outlet.code}`}
          primary={false}
        >
          <input type="hidden" name="business" value={id} />
          <input type="hidden" name="outlet" value={outlet.id} />
          <input type="hidden" name="active" value={String(!outlet.active)} />
        </ActionForm>
      </section>
    </main>
  )
}
