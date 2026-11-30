import { ActionForm } from '@/components/action-form'
import { setPassword } from './actions'

export default function SetPasswordPage() {
  return (
    <main className="page">
      <h1 className="mb-4 text-2xl font-bold">Atur nama dan sandi</h1>
      <div className="card">
        <ActionForm action={setPassword} submit="Simpan">
          <label className="block">
            Nama
            <input className="field" name="full_name" autoComplete="name" required />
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
