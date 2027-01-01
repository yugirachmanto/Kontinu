'use client'

import { TriangleAlert } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { cents } from '@/lib/payments'
import { rupiah } from '@/lib/purchasing'
import { parseAmount } from '@/lib/receiving'
import { recordCount } from '../petty-actions'
import { ProofField } from '../pembayaran/proof-field'

/** Hitung fisik: uang tunai di laci ditambah saldo rekening digital. */
export function CountForm({ business, outlet, book }: { business: string; outlet: string; book: number }) {
  const router = useRouter()
  const [cash, setCash] = useState('')
  const [digital, setDigital] = useState('')
  const [note, setNote] = useState('')
  const [photo, setPhoto] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, start] = useTransition()

  const inCash = cash.trim() ? parseAmount(cash) : 0
  const inDigital = digital.trim() ? parseAmount(digital) : 0
  const typed = Boolean(cash.trim() || digital.trim()) && inCash >= 0 && inDigital >= 0
  const diff = cents(inCash + inDigital - book)

  function submit() {
    setError(null)
    if (!typed) return setError('Isi uang tunai dan saldo digital. Isi 0 bila kosong.')
    if (inDigital > 0 && !photo) return setError('Foto saldo rekening digital wajib.')
    start(async () => {
      const result = await recordCount(business, outlet, inCash, inDigital, photo, note)
      if (!result.ok) return setError(result.message)
      router.push(`/usaha/${business}/pembelian/petty-cash?outlet=${outlet}`)
      router.refresh()
    })
  }

  return (
    <section className="space-y-4 rounded-md border border-line bg-surface-200 p-4">
      <p>
        Saldo Petty Cash di Buku <span className="font-mono font-semibold">{rupiah(book)}</span>
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          Uang Tunai (Rp)
          <input className="field" inputMode="decimal" value={cash} onChange={e => setCash(e.target.value)} />
        </label>
        <label className="block">
          Saldo Rekening Digital (Rp)
          <input className="field" inputMode="decimal" value={digital} onChange={e => setDigital(e.target.value)} />
        </label>
      </div>
      <ProofField business={business} outlet={outlet} folder="petty" label="Unggah Foto Saldo" onUploaded={setPhoto} />
      <label className="block">
        Catatan
        <input className="field" value={note} maxLength={280} onChange={e => setNote(e.target.value)} />
      </label>
      {typed && (
        <p className="font-semibold">
          {diff === 0 ? 'Cocok dengan buku.' : `${diff < 0 ? 'Kurang' : 'Lebih'} ${rupiah(Math.abs(diff))}, dicatat ke Selisih Kas.`}
        </p>
      )}
      {error && (
        <p role="alert" className="small flex items-start gap-2 text-error">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
      <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>
        {busy ? 'Menyimpan…' : 'Simpan Hitung Fisik'}
      </button>
    </section>
  )
}
