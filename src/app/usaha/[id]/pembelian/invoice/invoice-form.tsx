'use client'

import { Paperclip, TriangleAlert } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { shrink } from '@/lib/image'
import { rupiah } from '@/lib/purchasing'
import { amountText, parseAmount, PURCHASE_BUCKET } from '@/lib/receiving'
import { formatQty } from '@/lib/stock'
import { browserClient } from '@/lib/supabase/browser'
import { verifyInvoice } from '../receiving-actions'

export interface UnbilledLine {
  line_id: string
  receipt_number: string
  item_name: string
  uom: string
  remaining: number
  price: number
  price_includes_tax: boolean
  no_document: boolean
  day: string
}

const extras = [
  ['tax', 'PPN (Rp)'],
  ['discount', 'Diskon Nota (Rp)'],
  ['freight', 'Ongkir (Rp)'],
  ['other_cost', 'Biaya Lain (Rp)'],
] as const

export function InvoiceForm({ business, outlet, vendor, term, lines }: {
  business: string
  outlet: string
  vendor: string
  /** Tempo vendor dalam hari; kosong bila langsung dibayar. */
  term: number | null
  lines: UnbilledLine[]
}) {
  const router = useRouter()
  const [rows, setRows] = useState(() => lines.map(l => ({ picked: false, qty: amountText(l.remaining), price: amountText(l.price) })))
  const [number, setNumber] = useState('')
  const [date, setDate] = useState('')
  const [due, setDue] = useState('')
  const [included, setIncluded] = useState(lines.some(l => l.price_includes_tax))
  const [money, setMoney] = useState({ tax: '', discount: '', freight: '', other_cost: '' })
  const [file, setFile] = useState<{ path: string; name: string } | null>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const [busy, start] = useTransition()
  const patch = (index: number, change: Partial<(typeof rows)[number]>) => {
    setOver(false)
    setRows(list => list.map((r, i) => (i === index ? { ...r, ...change } : r)))
  }
  const goods = rows.reduce((sum, r) => sum + (r.picked ? (parseAmount(r.qty) || 0) * (parseAmount(r.price) || 0) : 0), 0)
  const value = (key: keyof typeof money) => parseAmount(money[key]) || 0
  const total = goods - value('discount') + value('freight') + value('other_cost') + (included ? 0 : value('tax'))

  async function attach(chosen: File | undefined) {
    if (!chosen) return
    setUploading(true)
    setError(null)
    try {
      const pdf = chosen.type === 'application/pdf'
      const body = pdf ? chosen : await shrink(chosen)
      const path = `${business}/${outlet}/inv/${crypto.randomUUID()}.${pdf ? 'pdf' : 'jpg'}`
      const { error: failed } = await browserClient()
        .storage.from(PURCHASE_BUCKET)
        .upload(path, body, { contentType: pdf ? 'application/pdf' : 'image/jpeg' })
      if (failed) throw failed
      setFile({ path, name: chosen.name })
    } catch {
      setError('Berkas belum terunggah. Gunakan foto atau PDF di bawah 5 MB, lalu coba lagi.')
    } finally {
      setUploading(false)
    }
  }

  function submit(accept: boolean) {
    setError(null)
    if (!number.trim()) return setError('Isi nomor invoice.')
    if (!date) return setError('Isi tanggal invoice.')
    if (due && due < date) return setError('Jatuh tempo tidak boleh sebelum tanggal invoice.')
    if (!file) return setError('Unggah foto atau PDF invoice.')
    const picked = lines.flatMap((l, i) => (rows[i]!.picked ? [{ receipt_line_id: l.line_id, qty: parseAmount(rows[i]!.qty), price: parseAmount(rows[i]!.price) }] : []))
    if (picked.length === 0) return setError('Centang minimal satu barang.')
    const bad = picked.findIndex(l => !(l.qty > 0) || !(l.price >= 0))
    if (bad >= 0) return setError(`Barang ke-${bad + 1} yang dicentang: isi jumlah dan harga.`)
    start(async () => {
      const result = await verifyInvoice(
        business,
        {
          outlet,
          vendor,
          header: {
            number,
            invoice_date: date,
            due_date: due || null,
            prices_include_tax: included,
            tax: value('tax'),
            discount: value('discount'),
            freight: value('freight'),
            other_cost: value('other_cost'),
            file_path: file.path,
          },
          lines: picked,
        },
        accept,
      )
      if (!result.ok) {
        setOver(Boolean(result.over))
        return setError(result.message)
      }
      router.push(`/usaha/${business}/pembelian/invoice/${result.id}`)
      router.refresh()
    })
  }

  if (lines.length === 0) return <p className="small text-ink-muted">Tidak ada barang dari vendor ini yang menunggu invoice.</p>

  return (
    <section className="space-y-4 rounded-md border border-line bg-surface-200 p-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block">
          Nomor Invoice
          <input className="field" value={number} maxLength={60} onChange={e => setNumber(e.target.value)} />
        </label>
        <label className="block">
          Tanggal Invoice
          <input className="field" type="date" value={date} onChange={e => setDate(e.target.value)} />
        </label>
        <label className="block">
          Jatuh Tempo
          <input className="field" type="date" min={date || undefined} value={due} onChange={e => setDue(e.target.value)} />
          <span className="hint">
            {term ? `Isi bila tertulis di invoice. Kalau kosong, ${term} hari dari tanggal invoice.` : 'Isi bila tertulis di invoice.'}
          </span>
        </label>
      </div>
      <ul className="divide-y divide-line">
        {lines.map((line, index) => {
          const row = rows[index]!
          return (
            <li key={line.line_id} className="space-y-2 py-3">
              <label className="flex cursor-pointer items-start gap-3">
                <input type="checkbox" className="check mt-1" checked={row.picked} onChange={e => patch(index, { picked: e.target.checked })} />
                <span>
                  <span className="block font-semibold">{line.item_name}</span>
                  <span className="small text-ink-muted">
                    {line.receipt_number} · {line.day} · belum ditagih {formatQty(line.remaining)} {line.uom}
                    {line.no_document && ' · tanpa dokumen'}
                  </span>
                </span>
              </label>
              {row.picked && (
                <div className="grid gap-3 sm:grid-cols-[10rem_12rem]">
                  <label className="block">
                    Jumlah Ditagih ({line.uom})
                    <input className="field" inputMode="decimal" value={row.qty} onChange={e => patch(index, { qty: e.target.value })} />
                    {parseAmount(row.qty) > line.remaining && <span className="hint">Yang diakui hanya {formatQty(line.remaining)}.</span>}
                  </label>
                  <label className="block">
                    Harga per {line.uom} (Rp)
                    <input className="field" inputMode="decimal" value={row.price} onChange={e => patch(index, { price: e.target.value })} />
                  </label>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <label className="flex cursor-pointer items-center gap-3">
        <input type="checkbox" className="check" checked={included} onChange={e => setIncluded(e.target.checked)} />
        Harga Termasuk PPN
      </label>
      <div className="grid gap-3 sm:grid-cols-4">
        {extras.map(([key, label]) => (
          <label key={key} className="block">
            {label}
            <input className="field" inputMode="decimal" value={money[key]} onChange={e => (setOver(false), setMoney(m => ({ ...m, [key]: e.target.value })))} />
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className={`btn ${uploading ? 'pointer-events-none opacity-60' : 'cursor-pointer'}`}>
          <Paperclip className="size-4" />
          {uploading ? 'Mengunggah…' : file ? 'Ganti Berkas' : 'Unggah Invoice'}
          <input
            type="file"
            accept="image/*,application/pdf"
            className="sr-only"
            disabled={uploading}
            onChange={e => {
              void attach(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </label>
        {file && <span className="small text-ink-muted">{file.name}</span>}
      </div>
      <p className="text-right font-semibold">
        Total <span className="font-mono">{rupiah(Math.round(total * 100) / 100)}</span>
      </p>
      {error && (
        <p role="alert" className="small flex items-start gap-2 text-error">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={busy || uploading} onClick={() => submit(false)}>
          {busy ? 'Memproses…' : 'Verifikasi'}
        </button>
        {over && (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => submit(true)}>
            Tetap Verifikasi
          </button>
        )}
      </div>
    </section>
  )
}
