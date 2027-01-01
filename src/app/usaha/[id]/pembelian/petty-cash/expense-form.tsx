'use client'

import { TriangleAlert } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { Select } from '@/components/select'
import type { PettyView } from '@/lib/petty'
import { formatDay, rupiah } from '@/lib/purchasing'
import { parseAmount } from '@/lib/receiving'
import { recordExpense } from '../petty-actions'
import { ProofField } from '../pembayaran/proof-field'

interface Props {
  business: string
  outlet: string
  today: string
  noPhotoLimit: number
  categories: PettyView['categories']
  receipts: PettyView['receipts']
}

export function ExpenseForm({ business, outlet, today, noPhotoLimit, categories, receipts }: Props) {
  const router = useRouter()
  const [category, setCategory] = useState('')
  const [receipt, setReceipt] = useState('')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(today)
  const [note, setNote] = useState('')
  const [photo, setPhoto] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, start] = useTransition()
  const other = !receipt && categories.find(c => c.id === category)?.other

  function submit() {
    setError(null)
    const value = parseAmount(amount)
    if (!receipt && !category) return setError('Pilih kategori.')
    if (!(value > 0)) return setError('Isi nominal.')
    if (other && !note.trim()) return setError('Kategori Lain-lain wajib diberi keterangan.')
    if (!photo && value > noPhotoLimit) return setError(`Nominal di atas ${rupiah(noPhotoLimit)} wajib foto nota.`)
    if (!photo && !note.trim()) return setError('Tanpa foto nota, keterangan wajib diisi.')
    start(async () => {
      const result = await recordExpense(business, outlet, { date, category_id: receipt ? '' : category, receipt_id: receipt, amount: value, note, photo_path: photo })
      if (!result.ok) return setError(result.message)
      router.push(`/usaha/${business}/pembelian/petty-cash?outlet=${outlet}`)
      router.refresh()
    })
  }

  return (
    <section className="space-y-4 rounded-md border border-line bg-surface-200 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {receipts.length > 0 && (
          <div className="sm:col-span-2">
            <Select
              label="Untuk Penerimaan Barang"
              name="receipt"
              defaultValue=""
              options={[
                { value: '', label: 'Bukan Biaya Pembelian' },
                ...receipts.map(r => ({ value: r.id, label: `${r.number} · ${r.vendor}`, hint: formatDay(r.date) })),
              ]}
              onChange={setReceipt}
              help="Pilih bila ini parkir atau ongkir saat belanja; biayanya masuk harga barang."
            />
          </div>
        )}
        {!receipt && (
          <Select label="Kategori" name="category" defaultValue={category} placeholder="Pilih Kategori" options={categories.map(c => ({ value: c.id, label: c.name }))} onChange={setCategory} />
        )}
        <label className="block">
          Nominal (Rp)
          <input className="field" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
        </label>
        <label className="block">
          Tanggal
          <input className="field" type="date" max={today} value={date} onChange={e => setDate(e.target.value)} />
        </label>
        <label className="block">
          Keterangan
          <input className="field" value={note} maxLength={280} onChange={e => setNote(e.target.value)} />
        </label>
      </div>
      <ProofField business={business} outlet={outlet} folder="petty" label="Unggah Foto Nota" onUploaded={setPhoto} />
      <p className="small text-ink-muted">Foto nota boleh kosong sampai {rupiah(noPhotoLimit)}, asal keterangan diisi.</p>
      {error && (
        <p role="alert" className="small flex items-start gap-2 text-error">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
      <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>
        {busy ? 'Menyimpan…' : 'Catat Pengeluaran'}
      </button>
    </section>
  )
}
