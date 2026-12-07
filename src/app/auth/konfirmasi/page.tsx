import { ActionForm } from '@/components/action-form'
import { confirmLink } from './actions'

// Tautan dipakai setelah tombol ditekan, supaya pemindai email tidak menghabiskannya.
export default async function ConfirmPage({
  searchParams,
}: {
  searchParams: Promise<{ token_hash?: string; type?: string }>
}) {
  const { token_hash = '', type = '' } = await searchParams
  return (
    <main className="page">
      <h1 className="mb-4 text-2xl font-bold">Lanjutkan ke Kontinu</h1>
      <ActionForm action={confirmLink} submit="Lanjutkan" block>
        <input type="hidden" name="token_hash" value={token_hash} />
        <input type="hidden" name="type" value={type} />
      </ActionForm>
    </main>
  )
}
