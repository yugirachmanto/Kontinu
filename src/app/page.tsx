import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { roleName, type Role } from '@/lib/roles'
import { requireUser } from '@/lib/supabase/server'
import { acceptInvitation } from './actions'
import { signOut } from './masuk/actions'

export default async function Home() {
  const { supabase, user } = await requireUser()
  const [businesses, invitations, isAdmin] = await Promise.all([
    supabase.from('businesses').select('id, name').order('name'),
    supabase.rpc('my_invitations'),
    supabase.rpc('am_i_platform_admin'),
  ])
  if (businesses.error || invitations.error) throw new Error('Data tidak bisa dimuat')
  const pending = (invitations.data ?? []) as { id: string; business_name: string; role: Role }[]

  return (
    <main className="page space-y-4">
      <header>
        <h1 className="text-2xl font-bold">Kontinu</h1>
        <p className="text-ink-muted">{user.email}</p>
      </header>

      {pending.map(invitation => (
        <section key={invitation.id} className="card">
          <p className="mb-3">
            Undangan ke <strong>{invitation.business_name}</strong> sebagai {roleName[invitation.role]}.
          </p>
          <ActionForm action={acceptInvitation} submit="Terima undangan">
            <input type="hidden" name="id" value={invitation.id} />
          </ActionForm>
        </section>
      ))}

      {businesses.data.map(business => (
        <Link key={business.id} href={`/usaha/${business.id}`} className="card block font-semibold">
          {business.name}
        </Link>
      ))}
      {businesses.data.length === 0 && pending.length === 0 && (
        <p className="text-ink-muted">Anda belum menjadi anggota usaha mana pun.</p>
      )}

      {isAdmin.data === true && (
        <Link href="/admin" className="btn">
          Admin Kontinu
        </Link>
      )}
      <form action={signOut}>
        <button className="btn">Keluar</button>
      </form>
    </main>
  )
}
