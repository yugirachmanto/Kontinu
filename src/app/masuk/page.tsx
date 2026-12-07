import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { signIn } from './actions'

export default function SignInPage() {
  return (
    <main className="page">
      <h1 className="mb-4 text-2xl font-bold">Masuk ke Kontinu</h1>
      <div className="card">
        <ActionForm action={signIn} submit="Masuk">
          <label className="block">
            Email
            <input className="field" type="email" name="email" autoComplete="username" required />
          </label>
          <label className="block">
            Sandi
            <input className="field" type="password" name="password" autoComplete="current-password" required />
          </label>
        </ActionForm>
      </div>
      <p className="mt-3">
        <Link className="underline" href="/lupa-sandi">
          Lupa sandi?
        </Link>
      </p>
      <p className="mt-1 text-ink-muted">Akun dibuat lewat undangan.</p>
    </main>
  )
}
