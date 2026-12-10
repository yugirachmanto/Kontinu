import { Mail } from 'lucide-react'
import Link from 'next/link'
import { AuthShell } from '@/components/auth-shell'
import { AuthForm, AuthInput } from '@/components/auth-form'
import { requestReset } from './actions'

export default function ForgotPasswordPage() {
  return (
    <AuthShell>
      <div className="auth-card">
        <h1 className="auth-title">Lupa Sandi</h1>
        <p className="auth-lead">Tulis email akun Anda. Kami kirim tautan untuk mengatur sandi baru.</p>
        <AuthForm action={requestReset} submit="Kirim Tautan">
          <AuthInput
            className="mt-5"
            label="Email Akun"
            type="email"
            name="email"
            autoComplete="username"
            placeholder="nama@usaha.com"
            autoCapitalize="none"
            spellCheck={false}
            required
            icon={<Mail className="auth-icon" aria-hidden="true" />}
          />
        </AuthForm>
        <p className="auth-note">
          <Link href="/masuk">Kembali ke Halaman Masuk</Link>
        </p>
      </div>
    </AuthShell>
  )
}
