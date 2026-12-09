import Link from 'next/link'
import { requireUser } from '@/lib/supabase/server'
import { PairForm } from './pair-form'

/** Dibuka di tablet kasir untuk memasangnya ke outlet dengan kode dari back office. */
export default async function PairPage() {
  const { user } = await requireUser()
  return (
    <main className="page">
      <h1 className="mb-1 text-2xl font-bold">Pasang Perangkat Kasir</h1>
      <p className="mb-4 text-ink-muted">Masuk sebagai {user.email}</p>
      <PairForm />
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Link href="/kasir" className="btn btn-block">
          Kembali ke Kasir
        </Link>
        <Link href="/" className="btn btn-block">
          Buka Back Office
        </Link>
      </div>
    </main>
  )
}
