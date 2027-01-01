'use client'

import { TriangleAlert } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { Select } from '@/components/select'
import type { PettyView } from '@/lib/petty'
import { DecisionButtons } from '../decision-buttons'
import { cancelExpense, decideExpense, decideTopup, requestTopup } from '../petty-actions'
import { ProofField } from '../pembayaran/proof-field'

export function RequestTopup({ business, outlet }: { business: string; outlet: string }) {
  return <DecisionButtons decisions={[{ label: 'Ajukan Isi Ulang', run: () => requestTopup(business, outlet) }]} />
}

export function DecideExpense({ business, id }: { business: string; id: string }) {
  return (
    <DecisionButtons
      decisions={[
        { label: 'Setujui', style: 'primary', run: () => decideExpense(business, id, true, '') },
        { label: 'Tolak', style: 'danger', reason: 'Alasan Penolakan', run: reason => decideExpense(business, id, false, reason) },
      ]}
    />
  )
}

export function CancelExpense({ business, id }: { business: string; id: string }) {
  return (
    <DecisionButtons
      decisions={[{ label: 'Batalkan', style: 'danger', reason: 'Alasan Pembatalan (salah catat)', run: reason => cancelExpense(business, id, reason) }]}
    />
  )
}

interface TopupProps {
  business: string
  outlet: string
  today: string
  topup: PettyView['topups'][number]
  can: PettyView['can']
  accounts: PettyView['bank_accounts']
}

/** Tombol sebuah pengajuan: pengaju membatalkan; penyetuju mencatat transfer, menolak, atau membatalkan transfer salah catat. */
export function TopupActions({ business, outlet, today, topup, can, accounts }: TopupProps) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [account, setAccount] = useState(accounts[0]?.id ?? '')
  const [date, setDate] = useState(today)
  const [proof, setProof] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, start] = useTransition()

  if (topup.status === 'approved') {
    return can.approve ? (
      <DecisionButtons
        decisions={[{ label: 'Batalkan Transfer', style: 'danger', reason: 'Alasan Pembatalan (salah catat)', run: reason => decideTopup(business, topup.id, 'void', { reason }) }]}
      />
    ) : null
  }
  if (topup.status !== 'requested') return null

  const approvable = can.approve && (!topup.mine || can.own)
  function approve() {
    setError(null)
    if (!account) return setError('Belum ada rekening bank atau e-wallet. Pemilik menambahkannya di Pengaturan Usaha, bagian Profil Keuangan.')
    if (!proof) return setError('Unggah bukti transfer dulu.')
    start(async () => {
      const result = await decideTopup(business, topup.id, 'approve', { account_id: account, proof_path: proof, transferred_on: date })
      if (!result.ok) return setError(result.message)
      setOpen(false)
      router.refresh()
    })
  }

  return (
    <div className="space-y-3">
      {open ? (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="Rekening Sumber" name={`bank-${topup.id}`} defaultValue={account} options={accounts.map(a => ({ value: a.id, label: a.name }))} onChange={setAccount} />
            <label className="block">
              Tanggal Transfer
              <input className="field" type="date" max={today} value={date} onChange={e => setDate(e.target.value)} />
            </label>
          </div>
          <ProofField business={business} outlet={outlet} folder="petty" onUploaded={setProof} />
          {error && (
            <p role="alert" className="small flex items-start gap-2 text-error">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={approve}>
              {busy ? 'Menyimpan…' : 'Catat Transfer'}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => (setOpen(false), setError(null))}>
              Kembali
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-start gap-2">
          {approvable && (
            <>
              <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
                Setujui dan Transfer
              </button>
              <DecisionButtons
                decisions={[{ label: 'Tolak', style: 'danger', reason: 'Alasan Penolakan', run: reason => decideTopup(business, topup.id, 'reject', { reason }) }]}
              />
            </>
          )}
          {topup.mine && can.hold && <DecisionButtons decisions={[{ label: 'Batalkan Pengajuan', run: () => decideTopup(business, topup.id, 'cancel', {}) }]} />}
        </div>
      )}
    </div>
  )
}
