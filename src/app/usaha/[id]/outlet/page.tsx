import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { formatCutoff, timezoneName, type Timezone } from '@/lib/outlet'
import { requireUser } from '@/lib/supabase/server'
import { addOutlet } from './actions'
import { OutletFields } from './fields'

export default async function OutletsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, user } = await requireUser()
  const [business, outlets, me] = await Promise.all([
    supabase.from('businesses').select('id, name').eq('id', id).maybeSingle(),
    supabase
      .from('outlets')
      .select('id, code, name, timezone, day_cutoff_minutes, active')
      .eq('business_id', id)
      .order('active', { ascending: false })
      .order('code'),
    supabase.from('memberships').select('role, active').eq('business_id', id).eq('user_id', user.id).maybeSingle(),
  ])
  if (!business.data) notFound()
  if (outlets.error) throw new Error('Data tidak bisa dimuat')
  // Hanya untuk tampilan; database yang menolak bila bukan pemilik.
  const isOwner = me.data?.role === 'owner' && me.data.active

  return (
    <main className="page space-y-4">
      <Link href={`/usaha/${id}`} className="btn">
        Kembali
      </Link>
      <h1 className="text-2xl font-bold">Outlet · {business.data.name}</h1>

      <section className="card">
        {outlets.data.map(outlet => (
          <div key={outlet.id} className="flex min-h-12 items-center gap-3 border-t border-line py-2 first:border-t-0">
            <div className="flex-1">
              <p>
                <span className="font-mono">{outlet.code}</span> · {outlet.name}
                {!outlet.active && <span className="text-ink-muted"> · nonaktif</span>}
              </p>
              <p className="text-ink-muted">
                {timezoneName[outlet.timezone as Timezone]} · ganti hari {formatCutoff(outlet.day_cutoff_minutes)}
              </p>
            </div>
            {isOwner && (
              <Link href={`/usaha/${id}/outlet/${outlet.id}`} className="btn">
                Ubah
              </Link>
            )}
          </div>
        ))}
      </section>

      {isOwner ? (
        <section className="card">
          <h2 className="mb-2 text-lg font-semibold">Tambah outlet</h2>
          <ActionForm action={addOutlet} submit="Tambah outlet">
            <input type="hidden" name="business" value={id} />
            <label className="block">
              Kode outlet
              <input
                className="field font-mono uppercase"
                name="code"
                minLength={2}
                maxLength={8}
                pattern="[A-Za-z0-9]{2,8}"
                autoCapitalize="characters"
                required
              />
              <span className="text-ink-muted">2–8 huruf atau angka, muncul di nomor struk. Tidak bisa diubah nanti.</span>
            </label>
            <OutletFields />
          </ActionForm>
        </section>
      ) : (
        <p className="text-ink-muted">Hanya pemilik yang bisa menambah atau mengubah outlet.</p>
      )}
    </main>
  )
}
