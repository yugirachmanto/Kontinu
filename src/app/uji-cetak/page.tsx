import { requireUser } from '@/lib/supabase/server'
import { PrintTest } from './print-test'

/**
 * Uji cetak tahap 3 (arsitektur bagian 1): dibuka di H10 dan, untuk uji dari perangkat lain,
 * di laptop atau HP lain dengan akun yang sama. Hanya untuk pengujian; dihapus setelah cara cetak dipilih.
 */
export default async function PrintTestPage() {
  const { user } = await requireUser()
  return (
    <main className="mx-auto max-w-lg space-y-4 p-4">
      <div>
        <h1 className="text-2xl font-bold">Uji Cetak</h1>
        <p className="small text-ink-muted">Masuk sebagai {user.email}</p>
      </div>
      <PrintTest userId={user.id} />
    </main>
  )
}
