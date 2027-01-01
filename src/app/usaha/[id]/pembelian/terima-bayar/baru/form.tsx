'use client'

import { Plus, Trash2, TriangleAlert } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { Select } from '@/components/select'
import { rupiah } from '@/lib/purchasing'
import { parseAmount } from '@/lib/receiving'
import { BankAccount, type VendorBank } from '../../bank-account'
import type { ItemChoice } from '../../data'
import { saveDirectPurchase, type DirectInput } from '../../direct-actions'
import { ProofField } from '../../pembayaran/proof-field'

interface Props {
  business: string
  outlet: string
  items: ItemChoice[]
  vendors: ({ value: string; label: string } & VendorBank)[]
  accounts: { value: string; label: string }[]
  /** Boleh membayar dari rekening bank (izin Bayar Vendor). */
  bank: boolean
}

const empty = (key: number) => ({ key, item: '', uom: '', qty: '', total: '' })

/** Satu layar Terima dan Bayar: barang sesuai nota, foto nota, dan cara membayarnya. */
export function DirectForm({ business, outlet, items, vendors, accounts, bank }: Props) {
  const router = useRouter()
  const [vendor, setVendor] = useState('')
  const [reason, setReason] = useState('')
  const [number, setNumber] = useState('')
  const [rows, setRows] = useState([empty(0)])
  const [next, setNext] = useState(1)
  const [paid, setPaid] = useState('ya')
  const [source, setSource] = useState<'petty' | 'bank'>('petty')
  const [account, setAccount] = useState(accounts[0]?.value ?? '')
  const [photo, setPhoto] = useState<string | null>(null)
  const [proof, setProof] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [duplicate, setDuplicate] = useState(false)
  const [busy, start] = useTransition()
  const patch = (key: number, change: Partial<ReturnType<typeof empty>>) => {
    setDuplicate(false)
    setRows(list => list.map(r => (r.key === key ? { ...r, ...change } : r)))
  }
  const total = rows.reduce((sum, r) => sum + (parseAmount(r.total) > 0 ? parseAmount(r.total) : 0), 0)

  function submit(confirm: boolean) {
    setError(null)
    setDuplicate(false)
    if (!vendor) return setError('Pilih vendor.')
    if (!reason.trim()) return setError('Isi alasan belanja.')
    const lines: DirectInput['lines'] = []
    for (const [index, row] of rows.entries()) {
      const qty = parseAmount(row.qty)
      const price = parseAmount(row.total)
      if (!row.item) return setError(`Baris ${index + 1}: pilih item.`)
      if (!(qty > 0)) return setError(`Baris ${index + 1}: isi jumlah.`)
      if (!(price > 0)) return setError(`Baris ${index + 1}: isi total harga.`)
      lines.push({ item_id: row.item, uom_id: row.uom, qty, total_price: price })
    }
    if (!photo) return setError('Unggah foto nota dulu.')
    const now = paid === 'ya'
    if (now && source === 'bank' && (!account || !proof)) return setError('Pilih rekening dan unggah bukti transfer.')
    start(async () => {
      const result = await saveDirectPurchase(
        business,
        {
          outlet,
          header: {
            vendor_id: vendor,
            reason,
            photo_path: photo,
            invoice_number: number,
            paid: now,
            source: now ? source : null,
            account_id: now && source === 'bank' ? account : null,
            proof_path: now && source === 'bank' ? proof : null,
          },
          lines,
        },
        confirm,
      )
      if (!result.ok) {
        setDuplicate(Boolean(result.duplicate))
        return setError(result.message)
      }
      router.push(`/usaha/${business}/pembelian/terima-bayar?outlet=${outlet}`)
      router.refresh()
    })
  }

  return (
    <section className="space-y-4 rounded-md border border-line bg-surface-200 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Select
          label="Vendor"
          name="vendor"
          placeholder="Pilih Vendor"
          defaultValue={vendor}
          options={vendors}
          onChange={setVendor}
          help={vendors.length === 0 ? 'Belum ada vendor. Minta pemilik menambahkannya.' : undefined}
        />
        <label className="block">
          Alasan Belanja
          <input className="field" value={reason} maxLength={280} onChange={e => setReason(e.target.value)} />
        </label>
      </div>
      <ul className="divide-y divide-line">
        {rows.map(row => {
          const item = items.find(i => i.id === row.item)
          return (
            <li key={row.key} className="space-y-3 py-3">
              <div className="flex items-end gap-3">
                <div className="min-w-0 flex-1">
                  <Select
                    label="Item"
                    name={`item-${row.key}`}
                    placeholder="Pilih Item"
                    defaultValue={row.item}
                    options={items.map(i => ({ value: i.id, label: i.label }))}
                    onChange={value => patch(row.key, { item: value, uom: items.find(i => i.id === value)?.defaultUom ?? '' })}
                  />
                </div>
                {rows.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-ghost tip"
                    data-tip="Hapus Baris"
                    aria-label="Hapus Baris"
                    onClick={() => setRows(list => list.filter(r => r.key !== row.key))}
                  >
                    <Trash2 className="size-4" />
                  </button>
                )}
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block">
                  Jumlah
                  <input className="field" inputMode="decimal" value={row.qty} onChange={e => patch(row.key, { qty: e.target.value })} />
                </label>
                {item ? (
                  <Select key={row.item} label="Satuan" name={`uom-${row.key}`} defaultValue={row.uom} options={item.uoms} onChange={uom => patch(row.key, { uom })} />
                ) : (
                  <span />
                )}
                <label className="block">
                  Total Harga (Rp)
                  <input className="field" inputMode="decimal" value={row.total} onChange={e => patch(row.key, { total: e.target.value })} />
                </label>
              </div>
            </li>
          )
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          className="btn"
          onClick={() => {
            setRows(list => [...list, empty(next)])
            setNext(next + 1)
          }}
        >
          <Plus className="size-4" />
          Tambah Barang
        </button>
        <p>
          Total <span className="font-mono font-semibold">{rupiah(total)}</span>
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          Nomor Nota
          <input className="field" value={number} maxLength={60} onChange={e => setNumber(e.target.value)} />
          <span className="hint">Boleh kosong; memakai nomor penerimaan.</span>
        </label>
        <Select
          label="Pembayaran"
          name="paid"
          defaultValue={paid}
          options={[
            { value: 'ya', label: 'Sudah Dibayar' },
            { value: 'belum', label: 'Belum Dibayar', hint: 'Menjadi hutang, ditagih lewat Invoice Pembelian' },
          ]}
          onChange={value => (setDuplicate(false), setPaid(value))}
        />
        {paid === 'ya' && bank && (
          <Select
            label="Sumber Dana"
            name="source"
            defaultValue={source}
            options={[
              { value: 'petty', label: 'Petty Cash' },
              { value: 'bank', label: 'Bank atau E-Wallet' },
            ]}
            onChange={value => (setDuplicate(false), setSource(value as 'petty' | 'bank'))}
          />
        )}
        {paid === 'ya' && bank && source === 'bank' && (
          <Select label="Rekening" name="account" placeholder="Pilih Rekening" defaultValue={account} options={accounts} onChange={setAccount} />
        )}
      </div>
      {paid === 'ya' && bank && source === 'bank' && vendor && <BankAccount key={vendor} vendor={vendors.find(v => v.value === vendor)!} />}
      <ProofField business={business} outlet={outlet} folder="direct" label="Unggah Foto Nota" onUploaded={setPhoto} />
      {paid === 'ya' && source === 'bank' && <ProofField business={business} outlet={outlet} onUploaded={setProof} />}
      {error && (
        <p role="alert" className="small flex items-start gap-2 text-error">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => submit(false)}>
          {busy ? 'Menyimpan…' : paid === 'ya' ? 'Terima dan Bayar' : 'Terima Barang'}
        </button>
        {duplicate && (
          <button type="button" className="btn" disabled={busy} onClick={() => submit(true)}>
            Tetap Simpan
          </button>
        )}
      </div>
    </section>
  )
}
