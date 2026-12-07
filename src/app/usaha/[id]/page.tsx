import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { Select } from '@/components/select'
import { roleName, roles, type Role } from '@/lib/roles'
import { requireUser } from '@/lib/supabase/server'
import { inviteMember, revokeInvitation, setMemberActive } from './actions'

export default async function BusinessPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, user } = await requireUser()
  const business = await supabase.from('businesses').select('id, name').eq('id', id).maybeSingle()
  if (!business.data) notFound()

  const [outlets, members, invitations] = await Promise.all([
    supabase.from('outlets').select('id, code, name, active').eq('business_id', id).order('code'),
    supabase.from('memberships').select('user_id, role, active').eq('business_id', id),
    supabase
      .from('invitations')
      .select('id, email, role')
      .eq('business_id', id)
      .is('accepted_at', null)
      .is('revoked_at', null)
      .gt('expires_at', new Date().toISOString()),
  ])
  if (outlets.error || members.error || invitations.error) throw new Error('Data tidak bisa dimuat')

  const profiles = await supabase
    .from('profiles')
    .select('user_id, full_name')
    .in('user_id', members.data.map(m => m.user_id))
  const names = new Map(profiles.data?.map(p => [p.user_id, p.full_name]))
  // Hanya untuk tampilan; database yang menolak bila bukan pemilik.
  const isOwner = members.data.some(m => m.user_id === user.id && m.role === 'owner' && m.active)

  return (
    <div className="max-w-2xl space-y-4">
      <h1 className="title">{business.data.name}</h1>

      <section className="card">
        <div className="mb-2 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Outlet</h2>
          <Link href={`/usaha/${id}/outlet`} className="btn">
            {isOwner ? 'Kelola outlet' : 'Lihat outlet'}
          </Link>
        </div>
        {outlets.data.map(outlet => (
          <p key={outlet.id}>
            <span className="font-mono">{outlet.code}</span> · {outlet.name}
            {!outlet.active && <span className="text-ink-muted"> · nonaktif</span>}
          </p>
        ))}
      </section>

      <section className="card space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Anggota</h2>
          {isOwner && (
            <Link href={`/usaha/${id}/izin`} className="btn">
              Atur izin
            </Link>
          )}
        </div>
        {members.data.map(member => (
          <div key={member.user_id} className="border-t border-line pt-3">
            <p>
              {names.get(member.user_id) || 'Tanpa nama'} · {roleName[member.role as Role]}
              {!member.active && ' · nonaktif'}
            </p>
            {isOwner && member.user_id !== user.id && (
              <ActionForm action={setMemberActive} submit={member.active ? 'Nonaktifkan' : 'Aktifkan'} primary={false}>
                <input type="hidden" name="business" value={id} />
                <input type="hidden" name="user" value={member.user_id} />
                <input type="hidden" name="active" value={String(!member.active)} />
              </ActionForm>
            )}
          </div>
        ))}
      </section>

      {isOwner && (
        <section className="card space-y-3">
          <h2 className="text-lg font-semibold">Undang anggota</h2>
          {invitations.data.map(invitation => (
            <div key={invitation.id} className="border-t border-line pt-3">
              <p>
                {invitation.email} · {roleName[invitation.role as Role]} · menunggu
              </p>
              <ActionForm action={revokeInvitation} submit="Cabut undangan" primary={false}>
                <input type="hidden" name="business" value={id} />
                <input type="hidden" name="id" value={invitation.id} />
              </ActionForm>
            </div>
          ))}
          <ActionForm action={inviteMember} submit="Kirim undangan">
            <input type="hidden" name="business" value={id} />
            <label className="block">
              Email
              <input className="field" type="email" name="email" required />
            </label>
            <Select
              label="Peran"
              name="role"
              defaultValue="cashier"
              options={roles.map(role => ({ value: role, label: roleName[role] }))}
            />
            <fieldset>
              <legend>Outlet (pemilik otomatis semua)</legend>
              {outlets.data.filter(outlet => outlet.active).map(outlet => (
                <label key={outlet.id} className="flex min-h-12 items-center gap-2">
                  <input type="checkbox" name="outlet" value={outlet.id} className="size-5" />
                  {outlet.name}
                </label>
              ))}
            </fieldset>
          </ActionForm>
        </section>
      )}
    </div>
  )
}
