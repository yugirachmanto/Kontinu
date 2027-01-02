'use client'

import { Paperclip, Sparkles, TriangleAlert } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition, type ReactNode } from 'react'
import { shrink } from '@/lib/image'
import { rupiah } from '@/lib/purchasing'
import { amountText, parseAmount, PURCHASE_BUCKET } from '@/lib/receiving'
import { formatQty } from '@/lib/stock'
import { browserClient } from '@/lib/supabase/browser'
import { verifyInvoice } from '../receiving-actions'
import { lineWarnings, type HeaderField, type InvoiceDraft } from '@/lib/invoice-read'
import { readInvoice } from './read-action'

export interface ReceiptPhoto {
  id: string
  receipt_id: string
  receipt_number: string
  kind: 'nota' | 'invoice'
  path: string
  url: string
}

export interface UnbilledLine {
  line_id: string
  receipt_id: string
  receipt_number: string
  item_name: string
  uom: string
  remaining: number
  price: number
  price_includes_tax: boolean
  no_document: boolean
  day: string
}

const photoLabel = { nota: 'Nota', invoice: 'Invoice' }

/** Isian hasil baca otomatis yang meragukan diberi tanda seru di ujungnya; hilang begitu diubah user. */
function Flagged({ note, picker, children }: { note?: string; picker?: boolean; children: ReactNode }) {
  return (
    <span className="relative block">
      {children}
      {note && (
        // Input tanggal punya tombol kalender di ujung, jadi ikonnya digeser ke sebelahnya.
        <span className={`absolute bottom-0 flex h-11 items-center ${picker ? 'right-11' : 'right-3'}`}>
          <span className="tip tip-top inline-flex text-amber" data-tip={note} role="img" aria-label={note} tabIndex={0}>
            <TriangleAlert className="size-4" />
          </span>
        </span>
      )}
    </span>
  )
}

/** Yang perlu diperiksa user setelah baca otomatis. */
function ReadNotes({ draft, total, lines }: { draft: InvoiceDraft; total: number; lines: UnbilledLine[] }) {
  if (draft.kind !== 'nota' && draft.kind !== 'invoice') {
    return (
      <p role="alert" className="small text-error">
        {draft.kind === 'surat_jalan' ? 'Ini terbaca sebagai surat jalan, bukan nota atau invoice.' : 'Ini tidak terbaca sebagai nota atau invoice.'} Form tidak diisi.
      </p>
    )
  }
  const notes = [
    ...draft.lines.filter(l => l.cancelled).map(l => `Dicoret di nota, tidak ditagih: ${l.text}`),
    ...draft.lines.filter(l => l.match === null && !l.cancelled).map(l => `Belum cocok dengan barang GR: ${l.text}`),
    ...draft.lines.flatMap(l =>
      l.match === null
        ? []
        : l.qty === null || l.unitPrice === null
          ? [`${lines[l.match]!.item_name}: jumlah atau harga tidak terbaca (satuan di nota ${l.unit ?? 'tidak tertulis'}).`]
          : [...new Set(Object.values(lineWarnings(l)).filter(Boolean))].map(w => `${lines[l.match!]!.item_name}: ${w}`),
    ),
    ...(draft.total !== null && Math.abs(draft.total - total) >= 1 ? [`Total di foto ${rupiah(draft.total)}, total di form ${rupiah(Math.round(total * 100) / 100)}.`] : []),
    ...(draft.number === null ? ['Nomor invoice tidak terlihat di foto.'] : []),
  ]
  return (
    <div role="status" className="small space-y-1 rounded-md border border-line p-3">
      <p className="font-semibold">Terisi dari foto. Periksa sebelum Verifikasi.</p>
      {draft.vendor && <p className="text-ink-muted">Nama di foto: {draft.vendor}</p>}
      {notes.map((note, i) => (
        <p key={i} className="flex items-start gap-2 text-amber">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          {note}
        </p>
      ))}
    </div>
  )
}

const extras = [
  ['tax', 'PPN (Rp)'],
  ['discount', 'Diskon Nota (Rp)'],
  ['freight', 'Ongkir (Rp)'],
  ['other_cost', 'Biaya Lain (Rp)'],
] as const

export function InvoiceForm({ business, outlet, vendor, term, lines, photos, canRead }: {
  business: string
  outlet: string
  vendor: string
  /** Tempo vendor dalam hari; kosong bila langsung dibayar. */
  term: number | null
  lines: UnbilledLine[]
  /** Foto nota/invoice yang sudah diunggah saat penerimaan. */
  photos: ReceiptPhoto[]
  /** Ada model AI aktif untuk membaca foto invoice. */
  canRead: boolean
}) {
  const router = useRouter()
  const [rows, setRows] = useState(() => lines.map(l => ({ picked: false, qty: amountText(l.remaining), price: amountText(l.price) })))
  const [number, setNumber] = useState('')
  const [date, setDate] = useState('')
  const [due, setDue] = useState('')
  const [included, setIncluded] = useState(lines.some(l => l.price_includes_tax))
  const [money, setMoney] = useState({ tax: '', discount: '', freight: '', other_cost: '' })
  const [chosenFile, setFile] = useState<{ path: string; name: string; from?: ReceiptPhoto } | null>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const [busy, start] = useTransition()
  const [reading, startReading] = useTransition()
  const [read, setRead] = useState<{ path: string; draft: InvoiceDraft } | null>(null)
  const [flags, setFlags] = useState<Record<string, string>>({})
  const unflag = (...keys: string[]) => setFlags(f => Object.fromEntries(Object.entries(f).filter(([k]) => !keys.includes(k))))
  const patch = (index: number, change: Partial<(typeof rows)[number]>) => {
    setOver(false)
    unflag(...Object.keys(change).map(k => `${k}:${index}`))
    setRows(list => list.map((r, i) => (i === index ? { ...r, ...change } : r)))
  }
  const goods = rows.reduce((sum, r) => sum + (r.picked ? (parseAmount(r.qty) || 0) * (parseAmount(r.price) || 0) : 0), 0)
  const value = (key: keyof typeof money) => parseAmount(money[key]) || 0
  const total = goods - value('discount') + value('freight') + value('other_cost') + (included ? 0 : value('tax'))
  const billed = new Set(lines.filter((_, i) => rows[i]!.picked).map(l => l.receipt_id))
  const offered = photos.filter(p => billed.has(p.receipt_id))
  // Foto GR yang sudah dipilih gugur bila barang dari GR itu batal ditagih.
  const file = chosenFile?.from && !billed.has(chosenFile.from.receipt_id) ? null : chosenFile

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

  /** Berkas invoice disimpan di foldernya sendiri, jadi foto GR disalin ke sana. */
  async function reuse(photo: ReceiptPhoto) {
    setUploading(true)
    setError(null)
    const ext = photo.path.endsWith('.pdf') ? 'pdf' : 'jpg'
    const path = `${business}/${outlet}/inv/${crypto.randomUUID()}.${ext}`
    const { error: failed } = await browserClient().storage.from(PURCHASE_BUCKET).copy(photo.path, path)
    if (failed) setError('Foto GR belum bisa dipakai. Coba lagi, atau unggah berkasnya.')
    else setFile({ path, name: `Foto ${photoLabel[photo.kind]} ${photo.receipt_number}`, from: photo })
    setUploading(false)
  }

  /** Isi form dari foto. Yang tidak terbaca dibiarkan; user tetap memeriksa lalu menekan Verifikasi. */
  function autofill(path: string) {
    setError(null)
    setRead(null)
    setFlags({})
    startReading(async () => {
      const result = await readInvoice(
        outlet,
        path,
        lines.map(l => ({ name: l.item_name, uom: l.uom, remaining: l.remaining, price: l.price })),
      ).catch(() => null)
      if (!result?.ok) return setError(result?.message ?? 'Foto belum bisa dibaca. Isi manual dari fotonya.')
      const draft = result.draft
      setRead({ path, draft })
      // Surat jalan atau dokumen lain bukan tagihan: jangan isi apa pun.
      if (draft.kind !== 'nota' && draft.kind !== 'invoice') return
      setOver(false)
      const marks: Record<string, string> = {}
      const header: [HeaderField, string, string | number | null][] = [
        ['invoice_number', 'number', draft.number],
        ['invoice_date', 'date', draft.date],
        ['due_date', 'due', draft.due],
        ['tax', 'tax', draft.tax],
        ['discount', 'discount', draft.discount],
        ['freight', 'freight', draft.freight],
        ['other_cost', 'other_cost', draft.otherCost],
        ['total', 'total', draft.total],
      ]
      // Yang memang tidak ada di nota tidak perlu ditandai, walau model menyebutnya meragukan.
      for (const [field, key, value] of header) if (value && draft.unsure.includes(field)) marks[key] = 'Kurang yakin, cocokkan dengan fotonya.'
      if (!draft.number) marks.number = 'Tidak terlihat di foto.'
      if (!draft.date) marks.date = 'Tidak terbaca di foto.'
      for (const found of draft.lines) {
        if (found.match === null) continue
        const warn = lineWarnings(found)
        if (warn.qty) marks[`qty:${found.match}`] = warn.qty
        if (warn.price) marks[`price:${found.match}`] = warn.price
      }
      setFlags(marks)
      if (draft.number) setNumber(draft.number)
      if (draft.date) setDate(draft.date)
      if (draft.due) setDue(draft.due)
      if (draft.includesTax !== null) setIncluded(draft.includesTax)
      setMoney(m => ({
        tax: draft.tax ? amountText(draft.tax) : m.tax,
        discount: draft.discount ? amountText(draft.discount) : m.discount,
        freight: draft.freight ? amountText(draft.freight) : m.freight,
        other_cost: draft.otherCost ? amountText(draft.otherCost) : m.other_cost,
      }))
      setRows(list =>
        list.map((row, index) => {
          const found = draft.lines.find(l => l.match === index)
          if (!found) return row
          return {
            picked: true,
            qty: found.qty === null ? row.qty : amountText(found.qty),
            price: found.unitPrice === null ? row.price : amountText(found.unitPrice),
          }
        }),
      )
    })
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
          <Flagged note={flags.number}>
            <input className={`field ${flags.number ? 'field-warn pr-10' : ''}`} value={number} maxLength={60} onChange={e => (unflag('number'), setNumber(e.target.value))} />
          </Flagged>
        </label>
        <label className="block">
          Tanggal Invoice
          <Flagged note={flags.date} picker>
            <input className={`field ${flags.date ? 'field-warn' : ''}`} type="date" value={date} onChange={e => (unflag('date'), setDate(e.target.value))} />
          </Flagged>
        </label>
        <label className="block">
          Jatuh Tempo
          <Flagged note={flags.due} picker>
            <input className={`field ${flags.due ? 'field-warn' : ''}`} type="date" min={date || undefined} value={due} onChange={e => (unflag('due'), setDue(e.target.value))} />
          </Flagged>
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
                    <Flagged note={flags[`qty:${index}`]}>
                      <input className={`field ${flags[`qty:${index}`] ? 'field-warn pr-10' : ''}`} inputMode="decimal" value={row.qty} onChange={e => patch(index, { qty: e.target.value })} />
                    </Flagged>
                    {parseAmount(row.qty) > line.remaining && <span className="hint">Yang diakui hanya {formatQty(line.remaining)}.</span>}
                  </label>
                  <label className="block">
                    Harga per {line.uom} (Rp)
                    <Flagged note={flags[`price:${index}`]}>
                      <input className={`field ${flags[`price:${index}`] ? 'field-warn pr-10' : ''}`} inputMode="decimal" value={row.price} onChange={e => patch(index, { price: e.target.value })} />
                    </Flagged>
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
            <Flagged note={flags[key]}>
              <input className={`field ${flags[key] ? 'field-warn pr-10' : ''}`} inputMode="decimal" value={money[key]} onChange={e => (setOver(false), unflag(key), setMoney(m => ({ ...m, [key]: e.target.value })))} />
            </Flagged>
          </label>
        ))}
      </div>
      {offered.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="font-semibold">Pakai Foto dari GR</legend>
          <p className="small text-ink-muted">Pilih hanya bila fotonya memang nota atau invoice dari vendor.</p>
          <ul className="flex flex-wrap gap-3">
            {offered.map(p => (
              <li key={p.id} className={`w-40 space-y-1 rounded-md border p-2 ${file?.from?.id === p.id ? 'border-brand' : 'border-line'}`}>
                <a href={p.url} target="_blank" rel="noreferrer" aria-label={`Lihat foto ${photoLabel[p.kind]} ${p.receipt_number}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url} alt="" className="h-28 w-full rounded object-contain" />
                </a>
                <span className="small block text-ink-muted">
                  {photoLabel[p.kind]} · {p.receipt_number}
                </span>
                <button type="button" className="btn w-full" disabled={uploading} aria-pressed={file?.from?.id === p.id} onClick={() => void reuse(p)}>
                  {file?.from?.id === p.id ? 'Dipakai' : 'Pakai Foto Ini'}
                </button>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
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
        {file && canRead && (
          <button type="button" className="btn" disabled={reading || busy || uploading} onClick={() => autofill(file.path)}>
            <Sparkles className="size-4" />
            {reading ? 'Membaca…' : 'Baca Otomatis'}
          </button>
        )}
      </div>
      {file && canRead && <p className="small text-ink-muted">Baca Otomatis mengirim foto dan daftar barang ini ke layanan AI (OpenAI).</p>}
      {file && read?.path === file.path && <ReadNotes draft={read.draft} total={total} lines={lines} />}
      <p className="text-right font-semibold">
        {flags.total && (
          <span className="tip tip-top mr-2 inline-flex align-text-bottom text-amber" data-tip={flags.total} role="img" aria-label={flags.total} tabIndex={0}>
            <TriangleAlert className="size-4" />
          </span>
        )}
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
