'use client'

import { TriangleAlert } from 'lucide-react'
import { useState, useTransition } from 'react'
import { parseAmount } from '@/lib/receiving'
import { saveDirectLimits } from '../../direct-actions'

export function LimitForm({ business, limit, daily }: { business: string; limit: number | null; daily: number | null }) {
  const [one, setOne] = useState(limit === null ? '' : String(limit).replace('.', ','))
  const [day, setDay] = useState(daily === null ? '' : String(daily).replace('.', ','))
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, start] = useTransition()

  function save() {
    setMessage(null)
    const value = (text: string) => (text.trim() ? parseAmount(text) : null)
    const per = value(one)
    const perDay = value(day)
    if ([per, perDay].some(v => v !== null && !(v > 0))) return setMessage({ ok: false, text: 'Isi angka lebih dari nol, atau kosongkan.' })
    start(async () => {
      const result = await saveDirectLimits(business, per, perDay)
      setMessage(result.ok ? { ok: true, text: 'Tersimpan.' } : { ok: false, text: result.message })
    })
  }

  return (
    <section className="space-y-4 rounded-md border border-line bg-surface-200 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          Batas per Pembelian (Rp)
          <input className="field" inputMode="decimal" value={one} onChange={e => setOne(e.target.value)} />
        </label>
        <label className="block">
          Batas per Hari per Outlet (Rp)
          <input className="field" inputMode="decimal" value={day} onChange={e => setDay(e.target.value)} />
        </label>
      </div>
      <p className="small text-ink-muted">Kosong berarti tanpa batas. Hanya pembelian yang sudah dibayar yang dihitung.</p>
      {message && (
        <p role="status" className={`small flex items-start gap-2 ${message.ok ? '' : 'text-error'}`}>
          {!message.ok && <TriangleAlert className="mt-0.5 size-4 shrink-0" />}
          {message.text}
        </p>
      )}
      <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
        {busy ? 'Menyimpan…' : 'Simpan Batas'}
      </button>
    </section>
  )
}
