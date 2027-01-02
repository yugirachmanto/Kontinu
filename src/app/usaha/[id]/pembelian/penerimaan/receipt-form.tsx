'use client'

import { Plus, Trash2, TriangleAlert } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { Select } from '@/components/select'
import { blankRow, parseAmount, type ReceiptRow } from '@/lib/receiving'
import { formatQty } from '@/lib/stock'
import type { ItemChoice } from '../data'
import { saveReceipt, type ReceiptLineInput } from '../receiving-actions'

interface Props {
  business: string
  outlet: string
  receipt: string | null
  order: string | null
  vendors: { value: string; label: string }[]
  items: ItemChoice[]
  /** Item yang sudah punya harga beli di outlet ini. */
  purchased: string[]
  initial: { vendor: string; reason: string; note: string; rows: ReceiptRow[]; documentDate?: string | null; lateReason?: string | null; receivedTime?: string }
  /** Hari bisnis outlet sekarang. */
  today: string
}

/** Isi GR: jumlah diterima dan ditolak, tanpa harga kecuali item yang belum pernah dibeli (tanpa PO). */
export function ReceiptForm({ business, outlet, receipt, order, vendors, items, purchased, initial, today }: Props) {
  const router = useRouter()
  const [vendor, setVendor] = useState(initial.vendor)
  const [reason, setReason] = useState(initial.reason)
  const [note, setNote] = useState(initial.note)
  const [rows, setRows] = useState(initial.rows)
  const [added, setAdded] = useState(0)
  const [date, setDate] = useState(initial.documentDate ?? today)
  const [lateReason, setLateReason] = useState(initial.lateReason ?? '')
  const [time, setTime] = useState(initial.receivedTime ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [busy, start] = useTransition()
  const patch = (key: string, change: Partial<ReceiptRow>) => {
    setSaved(false)
    setRows(list => list.map(r => (r.key === key ? { ...r, ...change } : r)))
  }
  const add = (bonus: boolean) => {
    setRows(list => [...list, blankRow(`baru-${added}`, bonus)])
    setAdded(n => n + 1)
  }

  function submit(send: boolean) {
    setError(null)
    setSaved(false)
    if (!order && !vendor) return setError('Pilih vendor.')
    const lines: ReceiptLineInput[] = []
    for (const [index, row] of rows.entries()) {
      const qty = parseAmount(row.qty)
      const rejected = parseAmount(row.rejected)
      if (!(qty >= 0) || !(rejected >= 0)) return setError(`Baris ${index + 1}: jumlah tidak dikenali.`)
      if (qty === 0 && rejected === 0) continue
      if (!row.order_line_id && !row.item_id) return setError(`Baris ${index + 1}: pilih item.`)
      const total = row.total.trim() ? parseAmount(row.total) : null
      if (total !== null && !(total > 0)) return setError(`Baris ${index + 1}: total harga tidak dikenali.`)
      lines.push({
        item_id: row.item_id,
        uom_id: row.uom_id,
        order_line_id: row.order_line_id,
        qty,
        rejected_qty: rejected,
        reject_reason: row.rejectReason,
        over_reason: row.overReason,
        total_price: total,
        bonus: row.bonus,
      })
    }
    if (lines.length === 0) return setError('Isi jumlah diterima atau ditolak minimal satu barang.')
    start(async () => {
      const result = await saveReceipt(business, { outlet, receipt, order, vendor: vendor || null, reason, note, lines, documentDate: date && date !== today ? date : null, lateReason, receivedLocal: time ? `${date || today}T${time}` : null }, send)
      const id = result.id
      if (!result.ok) setError(result.message)
      else setSaved(true)
      if (id && id !== receipt) router.replace(`/usaha/${business}/pembelian/penerimaan/${id}`)
      router.refresh()
    })
  }

  return (
    <section className="space-y-4 rounded-md border border-line bg-surface-200 p-4">
      {!order && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="Vendor" name="vendor" placeholder="Pilih Vendor" defaultValue={vendor} options={vendors} onChange={setVendor} />
          <label className="block">
            Alasan Tanpa PO
            <input className="field" value={reason} maxLength={280} onChange={e => setReason(e.target.value)} />
          </label>
        </div>
      )}
      <ul className="divide-y divide-line">
        {rows.map(row => {
          const item = items.find(i => i.id === row.item_id)
          const fromOrder = row.order_line_id !== null
          const qty = parseAmount(row.qty)
          const over = fromOrder && qty > (row.remaining ?? 0)
          const needsTotal = !order && !row.bonus && row.item_id !== '' && !purchased.includes(row.item_id)
          return (
            <li key={row.key} className="space-y-3 py-3">
              {fromOrder ? (
                <p>
                  <span className="block font-semibold">{row.name}</span>
                  <span className="small text-ink-muted">
                    Belum datang {formatQty(row.remaining ?? 0)} {row.uom}
                  </span>
                </p>
              ) : (
                <div className="flex items-end gap-3">
                  <div className="min-w-0 flex-1">
                    <Select
                      label={row.bonus ? 'Barang Bonus' : 'Item'}
                      name={`item-${row.key}`}
                      placeholder="Pilih Item"
                      defaultValue={row.item_id}
                      options={items.map(i => ({ value: i.id, label: i.label }))}
                      onChange={value => patch(row.key, { item_id: value, uom_id: items.find(i => i.id === value)?.defaultUom ?? '' })}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost tip"
                    data-tip="Hapus Baris"
                    aria-label="Hapus Baris"
                    onClick={() => setRows(list => list.filter(r => r.key !== row.key))}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-4">
                <label className="block">
                  Diterima
                  <input className="field" inputMode="decimal" value={row.qty} onChange={e => patch(row.key, { qty: e.target.value })} />
                </label>
                {!fromOrder && item && (
                  <Select
                    key={row.item_id}
                    label="Satuan"
                    name={`uom-${row.key}`}
                    defaultValue={row.uom_id}
                    options={item.uoms}
                    onChange={uom_id => patch(row.key, { uom_id })}
                  />
                )}
                <label className="block">
                  Ditolak
                  <input className="field" inputMode="decimal" value={row.rejected} onChange={e => patch(row.key, { rejected: e.target.value })} />
                </label>
                {needsTotal && (
                  <label className="block">
                    Total Harga Sesuai Nota (Rp)
                    <input className="field" inputMode="decimal" value={row.total} onChange={e => patch(row.key, { total: e.target.value })} />
                    <span className="hint">Item ini belum pernah dibeli di outlet ini.</span>
                  </label>
                )}
              </div>
              {parseAmount(row.rejected) > 0 && (
                <label className="block">
                  Alasan Ditolak
                  <input className="field" value={row.rejectReason} maxLength={140} onChange={e => patch(row.key, { rejectReason: e.target.value })} />
                </label>
              )}
              {over && (
                <label className="block">
                  Alasan Datang Lebih
                  <input className="field" value={row.overReason} maxLength={140} onChange={e => patch(row.key, { overReason: e.target.value })} />
                </label>
              )}
            </li>
          )
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        {!order && (
          <button type="button" className="btn" onClick={() => add(false)}>
            <Plus className="size-4" />
            Tambah Barang
          </button>
        )}
        <button type="button" className="btn btn-ghost" onClick={() => add(true)}>
          <Plus className="size-4" />
          Tambah Bonus
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          Tanggal Penerimaan
          <input className="field" type="date" max={today} value={date} onChange={e => (setSaved(false), setDate(e.target.value))} />
        </label>
        <label className="block">
          Jam Diterima
          <input className="field" type="time" value={time} onChange={e => (setSaved(false), setTime(e.target.value))} />
          <span className="hint">Boleh kosong. Isi bila barang datang sebelum opname hari itu.</span>
        </label>
        {(date < today || time !== '') && (
          <label className="block">
            Alasan Dicatat Terlambat
            <input className="field" value={lateReason} maxLength={280} onChange={e => (setSaved(false), setLateReason(e.target.value))} />
            <span className="hint">Wajib bila barangnya sudah dihitung opname sesudah diterima.</span>
          </label>
        )}
      </div>
      <label className="block">
        Catatan
        <input className="field" value={note} maxLength={280} onChange={e => setNote(e.target.value)} />
      </label>
      {error && (
        <p role="alert" className="small flex items-start gap-2 text-error">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
      {saved && !error && (
        <p role="status" className="small text-brand">
          Tersimpan.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {receipt ? (
          <>
            <button type="button" className="btn" disabled={busy} onClick={() => submit(false)}>
              Simpan Draf
            </button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => submit(true)}>
              {busy ? 'Memproses…' : 'Submit GR'}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => submit(false)}>
            {busy ? 'Menyimpan…' : 'Simpan dan Lanjut ke Foto'}
          </button>
        )}
      </div>
    </section>
  )
}
