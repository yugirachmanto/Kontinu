'use client'

import { TriangleAlert } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { decideCount, type CountStep } from '../../actions'

interface Props {
  business: string
  outlet: string
  count: string
  /** Pengguna adalah penghitungnya. */
  mine: boolean
  canApprove: boolean
  opening: boolean
  /** Draf belum diajukan: hanya bisa dibatalkan. */
  draft?: boolean
}

/** Keputusan atas opname yang diajukan: penghitung hanya bisa membatalkan; orang lain yang berizin menyetujui atau menolak. */
export function DecidePanel({ business, outlet, count, mine, canApprove, opening, draft = false }: Props) {
  const router = useRouter()
  const [reason, setReason] = useState('')
  const [rejecting, setRejecting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, run] = useTransition()

  function go(step: CountStep) {
    setError(null)
    run(async () => {
      const r = await decideCount(business, outlet, count, step, reason)
      if (!r.ok) return setError(r.message)
      router.refresh()
    })
  }

  return (
    <div className="space-y-3">
      {draft ? (
        <p className="small text-ink-muted">
          Draf ini milik anggota lain dan belum diajukan. Bila ditinggalkan, Anda bisa membatalkannya supaya outlet bisa membuat opname baru.
        </p>
      ) : mine ? (
        <p className="small text-ink-muted">Opname ini harus disetujui orang lain, bukan Anda sebagai penghitung. Anda masih bisa membatalkannya.</p>
      ) : !canApprove ? (
        <p className="small text-ink-muted">Anda tidak punya izin Setujui Opname.</p>
      ) : (
        <p className="small text-ink-muted">
          {opening ? 'Menyetujui menjadikan hasil hitung ini Stock Awal outlet.' : 'Menyetujui mencatat selisih hitungan dengan stok sistem pada jam hitung.'}
        </p>
      )}
      {rejecting && (
        <label className="block">
          Alasan Penolakan
          <input className="field" value={reason} maxLength={280} onChange={e => setReason(e.target.value)} />
        </label>
      )}
      {error && (
        <p role="alert" className="small flex items-start gap-2 text-error">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {!draft && !mine && canApprove && !rejecting && (
          <>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => go('approve')}>
              {busy ? 'Memproses…' : opening ? 'Setujui Stock Awal' : 'Setujui Opname'}
            </button>
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setRejecting(true)}>
              Tolak
            </button>
          </>
        )}
        {rejecting && (
          <>
            <button type="button" className="btn btn-danger-solid" disabled={busy || reason.trim() === ''} onClick={() => go('reject')}>
              Tolak Opname
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => setRejecting(false)}>
              Batal
            </button>
          </>
        )}
        {(mine || (canApprove && !rejecting)) && (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => go('cancel')}>
            Batalkan Opname
          </button>
        )}
      </div>
    </div>
  )
}
