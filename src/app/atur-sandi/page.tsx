import { ActionForm } from '@/components/action-form'
import { requireUser } from '@/lib/supabase/server'
import { setPassword } from './actions'

// Dipakai sesudah undangan (nama masih kosong) dan sesudah lupa sandi (nama sudah ada).
export default async function SetPasswordPage() {
  const { supabase, user } = await requireUser()
  const { data } = await supabase.from('profiles').select('full_name').eq('user_id', user.id).maybeSingle()
  const name = data?.full_name ?? ''
  return (
    <main className="page">
      <h1 className="mb-4 text-2xl font-bold">{name ? 'Atur sandi baru' : 'Atur nama dan sandi'}</h1>
      <p className="mb-3 text-ink-muted">{user.email}</p>
      <div className="card">
        <ActionForm action={setPassword} submit="Simpan">
          <label className="block">
            Nama
            <input className="field" name="full_name" autoComplete="name" defaultValue={name} required />
          </label>
          <label className="block">
            Sandi baru (minimal 10 karakter)
            <input className="field" type="password" name="password" autoComplete="new-password" minLength={10} required />
          </label>
        </ActionForm>
      </div>
    </main>
  )
}
