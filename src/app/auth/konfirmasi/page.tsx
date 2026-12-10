import { AuthShell, AuthSteps } from '@/components/auth-shell'
import { AuthForm } from '@/components/auth-form'
import { confirmLink } from './actions'

// Tautan dipakai setelah tombol ditekan, supaya pemindai email tidak menghabiskannya.
export default async function ConfirmPage({ searchParams }: { searchParams: Promise<{ token_hash?: string; type?: string }> }) {
  const { token_hash = '', type = '' } = await searchParams
  const invite = type === 'invite'
  return (
    <AuthShell>
      <div className="auth-card">
        {invite && <AuthSteps current={0} />}
        <h1 className="auth-title">{invite ? 'Konfirmasi Undangan' : 'Atur Ulang Sandi'}</h1>
        <p className="auth-lead">
          {invite
            ? 'Tekan tombol di bawah untuk mengonfirmasi email Anda, lalu atur nama dan sandi.'
            : 'Tekan tombol di bawah untuk melanjutkan ke pengaturan sandi baru.'}
        </p>
        <AuthForm action={confirmLink} submit={invite ? 'Konfirmasi Email' : 'Lanjutkan'}>
          <input type="hidden" name="token_hash" value={token_hash} />
          <input type="hidden" name="type" value={type} />
        </AuthForm>
      </div>
    </AuthShell>
  )
}
