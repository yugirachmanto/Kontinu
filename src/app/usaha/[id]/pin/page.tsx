import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { CancelLink, Confirm } from '@/components/overlay'
import { PageTitle } from '@/components/page-title'
import { permissionName } from '@/lib/permissions'
import { approvalPermissions } from '@/lib/pin'
import { requireUser } from '@/lib/supabase/server'
import { removePin, savePin } from './actions'

const dateFormat = new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Jakarta' })

function PinField({ name, label, hint }: { name: string; label: string; hint?: string }) {
  return (
    <label className="block">
      {label}
      <input
        className="field max-w-48 font-mono tracking-[0.5em]"
        name={name}
        type="password"
        inputMode="numeric"
        pattern="\d{6}"
        minLength={6}
        maxLength={6}
        autoComplete="off"
        required
      />
      {hint && <span className="hint">{hint}</span>}
    </label>
  )
}

export default async function PinPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ hapus?: string }> }) {
  const { id } = await params
  const { hapus } = await searchParams
  const { supabase, user } = await requireUser()
  const [pin, ...allowed] = await Promise.all([
    supabase.from('approver_pins').select('updated_at').eq('business_id', id).eq('user_id', user.id).maybeSingle(),
    ...approvalPermissions.map(p => supabase.rpc('can_i', { target_business: id, target_permission: p })),
  ])
  const granted = approvalPermissions.filter((_, i) => allowed[i]?.data === true)
  const savedAt = pin.data?.updated_at as string | undefined
  const base = `/usaha/${id}/pin`
  const hidden = <input type="hidden" name="business" value={id} />

  return (
    <div className="space-y-6">
      <div>
        <PageTitle title="PIN Persetujuan">
          PIN 6 angka untuk menyetujui diskon, compliment, atau void dari tablet kasir saat kasir tidak punya izinnya sendiri. Bisa dipakai tanpa
          internet. Jangan beri tahu PIN Anda kepada siapa pun.
        </PageTitle>
      </div>

      {granted.length === 0 ? (
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Anda belum punya izin menyetujui diskon, compliment, atau void di usaha ini. Izin diberikan pemilik usaha di menu Izin.
        </p>
      ) : (
        <>
          <section className="card max-w-xl space-y-2">
            <div className="flex justify-between gap-4">
              <span className="text-ink-muted">Status</span>
              <span className="font-semibold">{savedAt ? `Aktif sejak ${dateFormat.format(new Date(savedAt))}` : 'Belum Diatur'}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-ink-muted">Bisa Menyetujui</span>
              <span className="text-right font-semibold">{granted.map(p => permissionName[p]).join(', ')}</span>
            </div>
          </section>

          <section className="card max-w-xl space-y-4">
            <h2 className="heading">{savedAt ? 'Ganti PIN' : 'Atur PIN'}</h2>
            <ActionForm action={savePin} submit="Simpan PIN">
              {hidden}
              <PinField name="pin" label="PIN Baru" hint="6 angka. Tidak boleh angka sama semua atau berurutan, misalnya 111111 atau 123456." />
              <PinField name="confirm" label="Ulangi PIN" />
            </ActionForm>
            <p className="small text-ink-muted">
              Salah memasukkan PIN 5 kali di tablet mengunci PIN Anda di tablet itu selama 5 menit. Bila PIN diganti atau dihapus, tablet yang sedang
              offline masih memakai PIN lama sampai tersambung lagi.
            </p>
          </section>

          {savedAt && (
            <Link href={`${base}?hapus=1`} scroll={false} className="btn btn-danger">
              Hapus PIN
            </Link>
          )}
        </>
      )}

      {hapus && savedAt && (
        <Confirm title="Hapus PIN persetujuan?" closeHref={base}>
          <p className="text-ink-muted">Anda tidak bisa lagi menyetujui dari tablet kasir sampai PIN diatur ulang.</p>
          <ActionForm action={removePin} submit="Hapus PIN" variant="danger-solid" extra={<CancelLink href={base} />}>
            {hidden}
          </ActionForm>
        </Confirm>
      )}
    </div>
  )
}
