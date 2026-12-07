import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { requestReset } from './actions'

export default function ForgotPasswordPage() {
  return (
    <main className="page">
      <h1 className="mb-4 text-2xl font-bold">Lupa sandi</h1>
      <div className="card">
        <ActionForm action={requestReset} submit="Kirim tautan" block>
          <label className="block">
            Email akun
            <input className="field" type="email" name="email" autoComplete="username" required />
          </label>
        </ActionForm>
      </div>
      <p className="mt-3">
        <Link className="underline" href="/masuk">
          Kembali ke halaman masuk
        </Link>
      </p>
    </main>
  )
}
