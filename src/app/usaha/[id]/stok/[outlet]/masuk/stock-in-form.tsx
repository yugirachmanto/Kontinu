'use client'

import { CheckCircle2, Plus, TriangleAlert, X } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { Select } from '@/components/select'
import { recordStockIn } from '../../actions'

export interface StockInItem {
  id: string
  label: string
  uoms: { value: string; label: string }[]
}

interface Row {
  key: number
  item: string
  qty: string
  uom: string
}

/** Formulir Stok Masuk: beberapa baris item, jumlah, dan satuan; disimpan sekaligus. */
export function StockInForm({ business, outlet, items }: { business: string; outlet: string; items: StockInItem[] }) {
  const [rows, setRows] = useState<Row[]>([{ key: 1, item: '', qty: '', uom: '' }])
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(0)
  const [saving, save] = useTransition()
  const next = rows.reduce((max, r) => Math.max(max, r.key), 0) + 1
  const patch = (key: number, change: Partial<Row>) => setRows(list => list.map(r => (r.key === key ? { ...r, ...change } : r)))

  function submit() {
    setError(null)
    setSaved(0)
    const lines = rows.filter(r => r.item || r.qty)
    if (lines.length === 0) return setError('Isi minimal satu baris.')
    const parsed = lines.map(r => ({ item_id: r.item, qty: Number(r.qty.replace(',', '.')), uom_id: r.uom }))
    const bad = parsed.findIndex(l => !l.item_id || !(l.qty > 0))
    if (bad >= 0) return setError(`Baris ${bad + 1}: pilih item dan isi jumlah lebih dari nol.`)
    save(async () => {
      const r = await recordStockIn(business, outlet, parsed, note)
      if (!r.ok) return setError(r.message)
      setSaved(parsed.length)
      setRows([{ key: next, item: '', qty: '', uom: '' }])
      setNote('')
    })
  }

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-md border border-line bg-surface-200 p-4">
        {rows.map((row, index) => {
          const item = items.find(i => i.id === row.item)
          return (
            <div key={row.key} className="grid gap-3 sm:grid-cols-[1fr_8rem_9rem_auto] sm:items-end">
              <Select
                label={`Item Baris ${index + 1}`}
                name={`item-${row.key}`}
                placeholder="Pilih Item"
                defaultValue={row.item}
                options={items.map(i => ({ value: i.id, label: i.label }))}
                onChange={value => patch(row.key, { item: value, uom: '' })}
              />
              <label className="block">
                Jumlah
                <input className="field" inputMode="decimal" value={row.qty} onChange={e => patch(row.key, { qty: e.target.value })} />
              </label>
              <Select
                label="Satuan"
                name={`uom-${row.key}-${row.item}`}
                defaultValue={row.uom}
                options={item?.uoms ?? [{ value: '', label: '—' }]}
                onChange={value => patch(row.key, { uom: value })}
              />
              <button
                type="button"
                className="btn btn-ghost btn-icon tip"
                data-tip="Hapus Baris"
                aria-label="Hapus Baris"
                disabled={rows.length === 1}
                onClick={() => setRows(list => list.filter(r => r.key !== row.key))}
              >
                <X className="size-4" />
              </button>
            </div>
          )
        })}
        <button type="button" className="btn" onClick={() => setRows(list => [...list, { key: next, item: '', qty: '', uom: '' }])}>
          <Plus className="size-4" />
          Tambah Baris
        </button>
        <label className="block">
          Catatan
          <input className="field" value={note} maxLength={280} onChange={e => setNote(e.target.value)} />
          <span className="hint">Misalnya nama pemasok atau nomor nota. Opsional.</span>
        </label>
      </section>
      {error && (
        <p role="alert" className="small flex items-start gap-2 text-error">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
      {saved > 0 && (
        <p role="status" className="small flex items-start gap-2 text-brand">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
          {saved} baris stok masuk tersimpan.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={saving} onClick={submit}>
          {saving ? 'Menyimpan…' : 'Simpan Stok Masuk'}
        </button>
        <Link href={`/usaha/${business}/stok/${outlet}`} className="btn">
          Kembali ke Stok
        </Link>
      </div>
    </div>
  )
}
