'use client'

import { TriangleAlert } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { Select } from '@/components/select'
import type { Payables } from '@/lib/payments'
import { amountText, parseAmount } from '@/lib/receiving'
import { receiveRefund } from '../payment-actions'
import { ProofField } from './proof-field'

interface Props {
  business: string
  outlet: string
  vendor: string
  today: string
  credit: number
  accounts: Payables['accounts']
  preferred?: string
}

/** Vendor mengembalikan uang lebih bayar. */
export function RefundForm({ business, outlet, vendor, today, credit, accounts, preferred }: Props) {
  const router = useRouter()
  const [account, setAccount] = useState(preferred ?? accounts[0]?.id ?? '')
  const [amount, setAmount] = useState(amountText(credit))
  const [date, setDate] = useState(today)
  const [note, setNote] = useState('')
  const [proof, setProof] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, start] = useTransition()

  function submit() {
    setError(null)
    const value = parseAmount(amount)
    if (!(value > 0)) return setError('Isi nominal yang diterima.')
    if (!proof) return setError('Unggah bukti pengembalian dulu.')
    start(async () => {
      const result = await receiveRefund(business, outlet, vendor, { received_on: date, account_id: account, amount: value, proof_path: proof, note })
      if (!result.ok) return setError(result.message)
      router.push(`/usaha/${business}/pembelian/pembayaran?outlet=${outlet}`)
      router.refresh()
    })
  }

  return (
    <section className="space-y-4 rounded-md border border-line bg-surface-200 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Rekening Penerima" name="account" defaultValue={account} options={accounts.map(a => ({ value: a.id, label: a.name }))} onChange={setAccount} />
        <label className="block">
          Nominal (Rp)
          <input className="field" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
        </label>
        <label className="block">
          Tanggal Terima
          <input className="field" type="date" max={today} value={date} onChange={e => setDate(e.target.value)} />
        </label>
        <label className="block">
          Catatan
          <input className="field" value={note} maxLength={280} onChange={e => setNote(e.target.value)} />
        </label>
      </div>
      <ProofField business={business} outlet={outlet} onUploaded={setProof} />
      {error && (
        <p role="alert" className="small flex items-start gap-2 text-error">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
      <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>
        {busy ? 'Menyimpan…' : 'Catat Pengembalian'}
      </button>
    </section>
  )
}
