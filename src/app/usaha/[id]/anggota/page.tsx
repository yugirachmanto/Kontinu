import { MailX, Plus, UserCheck, UserX } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { CancelLink, Confirm, Drawer } from '@/components/overlay'
import { Select } from '@/components/select'
import { invitationResult } from '@/lib/form'
import { roleName, roles, type Role } from '@/lib/roles'
import { requireUser } from '@/lib/supabase/server'
import { inviteMember, revokeInvitation, setMemberActive } from './actions'

type Search = { panel?: string; status?: string; cabut?: string; undangan?: string }

const dateFormat = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' })

export default async function MembersPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const { id } = await params
  const search = await searchParams
  const { supabase, user } = await requireUser()
  const [outlets, members, access, invitations] = await Promise.all([
    supabase.from('outlets').select('id, code, name, active').eq('business_id', id).order('code'),
    supabase.from('memberships').select('user_id, role, active').eq('business_id', id),
    supabase.from('membership_outlets').select('user_id, outlet_id').eq('business_id', id),
    // Hanya pemilik yang bisa membaca undangan; bagi manager hasilnya kosong.
    supabase
      .from('invitations')
      .select('id, email, role, outlet_ids, expires_at')
      .eq('business_id', id)
      .is('accepted_at', null)
      .is('revoked_at', null)
      .gt('expires_at', new Date().toISOString())
      .order('expires_at'),
  ])
  if (outlets.error || members.error) throw new Error('Data tidak bisa dimuat')
  const me = members.data.find(m => m.user_id === user.id)
  if (!me || !me.active || (me.role !== 'owner' && me.role !== 'manager')) notFound()
  // Hanya untuk tampilan; fungsi database yang menolak bila bukan pemilik.
  const isOwner = me.role === 'owner'

  const profiles = await supabase
    .from('profiles')
    .select('user_id, full_name')
    .in('user_id', members.data.map(m => m.user_id))
  const names = new Map(profiles.data?.map(p => [p.user_id, p.full_name]))
  const codes = new Map(outlets.data.map(o => [o.id, o.code]))
  const outletText = (role: string, ids: string[]) =>
    role === 'owner' ? 'Semua Outlet' : ids.map(o => codes.get(o)).filter(Boolean).join(', ') || '—'
  const memberOutlets = (userId: string) => access.data?.filter(a => a.user_id === userId).map(a => a.outlet_id) ?? []

  const sorted = [...members.data].sort(
    (a, b) => Number(b.active) - Number(a.active) || roles.indexOf(a.role as Role) - roles.indexOf(b.role as Role),
  )
  const base = `/usaha/${id}/anggota`
  const pending = invitations.data ?? []
  const changing = isOwner ? members.data.find(m => m.user_id === search.status && m.user_id !== user.id) : undefined
  const revoking = isOwner ? pending.find(i => i.id === search.cabut) : undefined
  const result = search.undangan as Parameters<typeof invitationResult>[0] | undefined
  const notice = result && ['sent', 'not-sent', 'not-configured'].includes(result) ? invitationResult(result) : null
  const hidden = <input type="hidden" name="business" value={id} />

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="title">Anggota</h1>
          <p className="small mt-1 text-ink-muted">
            {members.data.filter(m => m.active).length} aktif
            {isOwner && ` · ${pending.length} undangan menunggu`}
          </p>
        </div>
        {isOwner && (
          <Link href={`${base}?panel=undang`} scroll={false} className="btn btn-primary">
            <Plus className="size-4" />
            Undang Anggota
          </Link>
        )}
      </div>

      {notice && (
        <p
          role="status"
          className={`small rounded-md border px-4 py-3 ${notice.ok ? 'border-brand/30 bg-surface-300 text-brand-strong' : 'border-error/30 bg-surface-200 text-error'}`}
        >
          {notice.message}
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border border-line bg-surface-200">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Nama</th>
              <th scope="col">Peran</th>
              <th scope="col">Outlet</th>
              <th scope="col">Status</th>
              {isOwner && (
                <th scope="col" className="w-px">
                  <span className="sr-only">Aksi</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {sorted.map(member => (
              <tr key={member.user_id} className={member.active ? '' : 'text-ink-muted'}>
                <td className="font-semibold">
                  {names.get(member.user_id) || 'Tanpa Nama'}
                  {member.user_id === user.id && <span className="small font-normal text-ink-muted"> (Anda)</span>}
                </td>
                <td>{roleName[member.role as Role]}</td>
                <td className="font-mono">{outletText(member.role, memberOutlets(member.user_id))}</td>
                <td>
                  <span className={member.active ? 'tag tag-ok' : 'tag'}>{member.active ? 'Aktif' : 'Nonaktif'}</span>
                </td>
                {isOwner && (
                  <td>
                    {member.user_id !== user.id && (
                      <Link
                        href={`${base}?status=${member.user_id}`}
                        scroll={false}
                        className={`btn btn-ghost btn-icon tip tip-left ${member.active ? 'text-error' : ''}`}
                        aria-label={`${member.active ? 'Nonaktifkan' : 'Aktifkan'} ${names.get(member.user_id) || 'anggota'}`}
                        data-tip={member.active ? 'Nonaktifkan' : 'Aktifkan'}
                      >
                        {member.active ? <UserX className="size-4" /> : <UserCheck className="size-4" />}
                      </Link>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {isOwner && pending.length > 0 && (
        <section className="space-y-3">
          <h2 className="heading">Undangan Menunggu</h2>
          <div className="overflow-x-auto rounded-lg border border-line bg-surface-200">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Email</th>
                  <th scope="col">Peran</th>
                  <th scope="col">Outlet</th>
                  <th scope="col">Berlaku sampai</th>
                  <th scope="col" className="w-px">
                    <span className="sr-only">Aksi</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {pending.map(invitation => (
                  <tr key={invitation.id}>
                    <td className="font-semibold">{invitation.email}</td>
                    <td>{roleName[invitation.role as Role]}</td>
                    <td className="font-mono">{outletText(invitation.role, invitation.outlet_ids)}</td>
                    <td>{dateFormat.format(new Date(invitation.expires_at))}</td>
                    <td>
                      <Link
                        href={`${base}?cabut=${invitation.id}`}
                        scroll={false}
                        className="btn btn-ghost btn-icon tip tip-left text-error"
                        aria-label={`Cabut Undangan ${invitation.email}`}
                        data-tip="Cabut Undangan"
                      >
                        <MailX className="size-4" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {isOwner && search.panel === 'undang' && (
        <Drawer title="Undang Anggota" closeHref={base}>
          <ActionForm action={inviteMember} submit="Kirim Undangan" extra={<CancelLink href={base} />}>
            {hidden}
            <label className="block">
              Email
              <input className="field" type="email" name="email" autoComplete="off" autoFocus required />
              <span className="hint">Orangnya masuk dengan email ini setelah menerima undangan.</span>
            </label>
            <Select
              label="Peran"
              name="role"
              defaultValue="cashier"
              options={roles.map(role => ({ value: role, label: roleName[role] }))}
            />
            <fieldset>
              <legend>Outlet yang Boleh Diakses</legend>
              <div className="mt-1 divide-y divide-line rounded-md border border-line">
                {outlets.data
                  .filter(outlet => outlet.active)
                  .map(outlet => (
                    <label key={outlet.id} className="flex h-10 cursor-pointer items-center gap-3 px-3 hover:bg-surface-100">
                      <input type="checkbox" name="outlet" value={outlet.id} className="check" />
                      <span className="font-mono text-ink-muted">{outlet.code}</span>
                      {outlet.name}
                    </label>
                  ))}
              </div>
              <span className="hint">Pemilik otomatis boleh mengakses semua outlet.</span>
            </fieldset>
          </ActionForm>
        </Drawer>
      )}

      {changing && (
        <Confirm
          title={`${changing.active ? 'Nonaktifkan' : 'Aktifkan'} ${names.get(changing.user_id) || 'anggota ini'}?`}
          closeHref={base}
        >
          <p className="text-ink-muted">
            {changing.active
              ? 'Orang ini tidak bisa masuk ke usaha ini sampai diaktifkan lagi. Riwayat transaksinya tetap tersimpan.'
              : 'Orang ini bisa masuk lagi dengan peran dan outlet yang sama seperti sebelumnya.'}
          </p>
          <ActionForm
            action={setMemberActive}
            submit={changing.active ? 'Nonaktifkan' : 'Aktifkan'}
            variant={changing.active ? 'danger-solid' : 'primary'}
            extra={<CancelLink href={base} />}
          >
            {hidden}
            <input type="hidden" name="user" value={changing.user_id} />
            <input type="hidden" name="active" value={String(!changing.active)} />
          </ActionForm>
        </Confirm>
      )}

      {revoking && (
        <Confirm title={`Cabut undangan untuk ${revoking.email}?`} closeHref={base}>
          <p className="text-ink-muted">Tautan di email undangan tidak bisa dipakai lagi. Anda bisa mengundang ulang kapan saja.</p>
          <ActionForm action={revokeInvitation} submit="Cabut Undangan" variant="danger-solid" extra={<CancelLink href={base} />}>
            {hidden}
            <input type="hidden" name="id" value={revoking.id} />
          </ActionForm>
        </Confirm>
      )}
    </div>
  )
}
