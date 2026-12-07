import { ActionForm } from '@/components/action-form'
import { PasswordField } from '@/components/password-field'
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
        <ActionForm action={setPassword} submit="Simpan" block>
          <label className="block">
            Nama
            <input className="field" name="full_name" autoComplete="name" defaultValue={name} required />
          </label>
          <PasswordField label="Sandi baru (minimal 10 karakter)" name="password" autoComplete="new-password" minLength={10} />
        </ActionForm>
      </div>
    </main>
  )
}
