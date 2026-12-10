import { User } from 'lucide-react'
import { AuthEmail, AuthShell, AuthSteps } from '@/components/auth-shell'
import { AuthForm, AuthInput, AuthPassword } from '@/components/auth-form'
import { requireUser } from '@/lib/supabase/server'
import { setPassword } from './actions'

// Dipakai sesudah undangan (?undangan=1, atau nama masih kosong) dan sesudah lupa sandi.
export default async function SetPasswordPage({ searchParams }: { searchParams: Promise<{ undangan?: string }> }) {
  const { supabase, user } = await requireUser()
  const { data } = await supabase.from('profiles').select('full_name').eq('user_id', user.id).maybeSingle()
  const name = data?.full_name ?? ''
  const invited = (await searchParams).undangan === '1' || !name
  return (
    <AuthShell>
      <div className="auth-card">
        {invited && <AuthSteps current={1} />}
        <h1 className="auth-title">{invited ? 'Atur Nama dan Sandi' : 'Atur Sandi Baru'}</h1>
        <p className="auth-lead">
          {invited ? 'Nama ini yang dilihat rekan kerja dan tercatat di struk serta laporan.' : 'Sandi lama tidak berlaku lagi setelah ini disimpan.'}
        </p>
        <AuthEmail label="Akun" email={user.email ?? ''} />
        <AuthForm action={setPassword} submit={invited ? 'Simpan dan Masuk' : 'Simpan Sandi'}>
          {invited && <input type="hidden" name="flow" value="invite" />}
          <AuthInput
            label="Nama"
            name="full_name"
            autoComplete="name"
            defaultValue={name}
            required
            icon={<User className="auth-icon" aria-hidden="true" />}
          />
          <AuthPassword label="Sandi Baru" hint="Minimal 10 karakter." />
        </AuthForm>
      </div>
    </AuthShell>
  )
}
