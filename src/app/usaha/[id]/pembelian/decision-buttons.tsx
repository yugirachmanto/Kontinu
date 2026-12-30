'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import type { PurchaseOutcome } from './actions'

export interface Decision {
  label: string
  run: (reason: string) => Promise<PurchaseOutcome>
  style?: 'primary' | 'danger'
  /** Label isian alasan; bila diisi, alasan wajib sebelum dijalankan. */
  reason?: string
}

/** Tombol keputusan sebuah dokumen; yang butuh alasan membuka isian dulu. */
export function DecisionButtons({ decisions }: { decisions: Decision[] }) {
  const router = useRouter()
  const [asking, setAsking] = useState<Decision | null>(null)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, start] = useTransition()

  function run(decision: Decision, text: string) {
    setError(null)
    start(async () => {
      const result = await decision.run(text)
      if (!result.ok) return setError(result.message)
      setAsking(null)
      setReason('')
      router.refresh()
    })
  }

  const look = (d: Decision) => (d.style === 'primary' ? 'btn btn-primary' : d.style === 'danger' ? 'btn btn-danger' : 'btn')

  return (
    <div className="space-y-3">
      {asking ? (
        <form
          className="space-y-3"
          onSubmit={event => {
            event.preventDefault()
            if (!reason.trim()) return setError('Isi alasannya.')
            run(asking, reason.trim())
          }}
        >
          <label className="block">
            {asking.reason}
            <input className="field" value={reason} onChange={e => setReason(e.target.value)} maxLength={280} autoFocus />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={look(asking)} disabled={busy}>
              {busy ? 'Memproses…' : asking.label}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => (setAsking(null), setError(null))}>
              Kembali
            </button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {decisions.map(d => (
            <button key={d.label} type="button" className={look(d)} disabled={busy} onClick={() => (d.reason ? setAsking(d) : run(d, ''))}>
              {d.label}
            </button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="small text-error">
          {error}
        </p>
      )}
    </div>
  )
}
