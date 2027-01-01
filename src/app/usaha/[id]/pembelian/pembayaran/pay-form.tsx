'use client'

import { Plus, Trash2, TriangleAlert } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { Select } from '@/components/select'
import { cents, type Payables } from '@/lib/payments'
import { rupiah } from '@/lib/purchasing'
import { amountText, parseAmount } from '@/lib/receiving'
import { BankAccount, type VendorBank } from '../bank-account'
import { payVendor } from '../payment-actions'
import { ProofField } from './proof-field'

const CREDIT = 'credit'
const PETTY = 'petty'

interface Props {
  business: string
  outlet: string
  vendor: string
  bank: VendorBank
  today: string
  credit: number
  accounts: Payables['accounts']
  petty?: Payables['petty']
  invoices: (Payables['invoices'][number] & { day: string; dueDay: string | null })[]
}

/** Bayar satu vendor: pilih invoice, lalu isi sumber dananya. */
export function PayForm({ business, outlet, vendor, bank, today, credit, accounts, petty, invoices }: Props) {
  const router = useRouter()
  const options = [...accounts.map(a => ({ value: a.id, label: a.name })), ...(petty ? [{ value: PETTY, label: `Petty Cash (${rupiah(petty.cash)})` }] : []), ...(credit > 0 ? [{ value: CREDIT, label: `Lebih Bayar Vendor (${rupiah(credit)})` }] : [])]
  const [rows, setRows] = useState(() => invoices.map(i => ({ picked: false, amount: amountText(cents(i.payable - i.paid)) })))
  const [sources, setSources] = useState([{ key: 0, account: options[0]?.value ?? '', amount: '' }])
  const [date, setDate] = useState(today)
  const [note, setNote] = useState('')
  const [reason, setReason] = useState('')
  const [proof, setProof] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [duplicate, setDuplicate] = useState(false)
  const [busy, start] = useTransition()

  const chosen = cents(rows.reduce((sum, r) => sum + (r.picked ? parseAmount(r.amount) || 0 : 0), 0))
  // Satu sumber yang dikosongkan berarti sebesar invoice yang dipilih.
  const amountOf = (s: (typeof sources)[number]) => (sources.length === 1 && !s.amount.trim() ? chosen : parseAmount(s.amount) || 0)
  const total = cents(sources.reduce((sum, s) => sum + amountOf(s), 0))
  const fromBank = sources.some(s => s.account !== CREDIT && s.account !== PETTY && amountOf(s) > 0)
  const excess = cents(total - chosen)
  const patch = (key: number, change: Partial<(typeof sources)[number]>) => {
    setDuplicate(false)
    setSources(list => list.map(s => (s.key === key ? { ...s, ...change } : s)))
  }

  function submit(confirm: boolean) {
    setError(null)
    const allocations = invoices.flatMap((i, n) => (rows[n]!.picked ? [{ invoice_id: i.id, amount: parseAmount(rows[n]!.amount) }] : []))
    if (allocations.some(a => !(a.amount > 0))) return setError('Isi nominal setiap invoice yang dicentang.')
    const used = sources.map(s =>
      s.account === PETTY ? { account_id: null, petty: true, amount: amountOf(s) } : { account_id: s.account === CREDIT ? null : s.account, amount: amountOf(s) },
    )
    if (used.some(s => !(s.amount > 0))) return setError('Isi nominal setiap sumber dana.')
    if (excess < 0) return setError('Sumber dana masih kurang dari invoice yang dipilih.')
    const fromPetty = sources.some(s => s.account === PETTY)
    if (excess > 0 && fromPetty) return setError('Dengan sumber Petty Cash, total sumber harus sama dengan total invoice.')
    if (excess > 0 && !reason.trim()) return setError('Isi alasan lebih bayar.')
    if (fromBank && !proof) return setError('Unggah bukti transfer dulu.')
    start(async () => {
      const result = await payVendor(
        business,
        { outlet, vendor, header: { paid_on: date, proof_path: proof, note, excess_reason: reason }, sources: used, allocations },
        confirm,
      )
      if (!result.ok) {
        setDuplicate(Boolean(result.duplicate))
        return setError(result.message)
      }
      router.push(`/usaha/${business}/pembelian/pembayaran?outlet=${outlet}`)
      router.refresh()
    })
  }

  if (options.length === 0) {
    return <p className="small text-ink-muted">Belum ada rekening bank atau e-wallet. Pemilik menambahkannya di Pengaturan Usaha, bagian Profil Keuangan.</p>
  }

  return (
    <section className="space-y-4 rounded-md border border-line bg-surface-200 p-4">
      {invoices.length === 0 ? (
        <p className="small text-ink-muted">Tidak ada invoice yang belum lunas. Transfer yang terlanjur dikirim dicatat sebagai lebih bayar.</p>
      ) : (
        <ul className="divide-y divide-line">
          {invoices.map((invoice, n) => {
            const row = rows[n]!
            const set = (change: Partial<typeof row>) => {
              setDuplicate(false)
              setRows(list => list.map((r, i) => (i === n ? { ...r, ...change } : r)))
            }
            return (
              <li key={invoice.id} className="flex flex-wrap items-center gap-3 py-3">
                <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
                  <input type="checkbox" className="check mt-1" checked={row.picked} onChange={e => set({ picked: e.target.checked })} />
                  <span>
                    <span className="block font-mono font-semibold">{invoice.number}</span>
                    <span className="small text-ink-muted">
                      {invoice.day} · sisa {rupiah(cents(invoice.payable - invoice.paid))}
                      {invoice.paid > 0 && ` dari ${rupiah(invoice.payable)}`}
                      {invoice.due_date &&
                        (invoice.due_date < today ? <span className="text-error"> · lewat jatuh tempo {invoice.dueDay}</span> : ` · jatuh tempo ${invoice.dueDay}`)}
                    </span>
                  </span>
                </label>
                {row.picked && (
                  <label className="block w-full sm:w-48">
                    Dibayar (Rp)
                    <input className="field" inputMode="decimal" value={row.amount} onChange={e => set({ amount: e.target.value })} />
                  </label>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <p className="text-right font-semibold">
        Invoice Dipilih <span className="font-mono">{rupiah(chosen)}</span>
      </p>
      <div className="space-y-3">
        <h2 className="heading">Sumber Dana</h2>
        {sources.map(source => (
          <div key={source.key} className="flex flex-wrap items-end gap-3">
            <div className="min-w-48 flex-1">
              <Select
                label="Rekening"
                name={`account-${source.key}`}
                defaultValue={source.account}
                options={options}
                onChange={account => patch(source.key, { account })}
              />
            </div>
            <label className="block w-full sm:w-48">
              Nominal (Rp)
              <input
                className="field"
                inputMode="decimal"
                value={source.amount}
                placeholder={sources.length === 1 ? amountText(chosen) : ''}
                onChange={e => patch(source.key, { amount: e.target.value })}
              />
            </label>
            {sources.length > 1 && (
              <button
                type="button"
                className="btn btn-ghost tip"
                data-tip="Hapus Sumber"
                aria-label="Hapus Sumber"
                onClick={() => setSources(list => list.filter(s => s.key !== source.key))}
              >
                <Trash2 className="size-4" />
              </button>
            )}
          </div>
        ))}
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => setSources(list => [...list, { key: Math.max(...list.map(s => s.key)) + 1, account: options[0]!.value, amount: '' }])}
        >
          <Plus className="size-4" />
          Tambah Sumber
        </button>
      </div>
      {sources.some(s => s.account !== CREDIT && s.account !== PETTY) && <BankAccount vendor={bank} />}
      {petty && sources.some(s => s.account === PETTY && amountOf(s) > petty.cash) && (
        <p className="small text-ink-muted">Saldo Petty Cash tidak cukup. Sisanya tercatat di AP - PC.</p>
      )}
      {excess > 0 && (
        <label className="block">
          Alasan Lebih Bayar
          <input className="field" value={reason} maxLength={280} onChange={e => setReason(e.target.value)} />
          <span className="hint">{rupiah(excess)} dicatat sebagai saldo Lebih Bayar Vendor.</span>
        </label>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          Tanggal Bayar
          <input className="field" type="date" max={today} value={date} onChange={e => setDate(e.target.value)} />
        </label>
        <label className="block">
          Catatan
          <input className="field" value={note} maxLength={280} onChange={e => setNote(e.target.value)} />
        </label>
      </div>
      {fromBank && <ProofField business={business} outlet={outlet} onUploaded={setProof} />}
      <p className="text-right font-semibold">
        Total Bayar <span className="font-mono">{rupiah(total)}</span>
      </p>
      {error && (
        <p role="alert" className="small flex items-start gap-2 text-error">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => submit(false)}>
          {busy ? 'Menyimpan…' : 'Catat Pembayaran'}
        </button>
        {duplicate && (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => submit(true)}>
            Tetap Catat
          </button>
        )}
      </div>
      <p className="small text-ink-muted">Aplikasi hanya mencatat. Transfernya tetap dilakukan di bank.</p>
    </section>
  )
}
