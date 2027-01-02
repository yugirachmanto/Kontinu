'use client'

import { Plus, TriangleAlert, X } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { PastDateIcon } from '@/components/past-date-icon'
import { Select } from '@/components/select'
import { saveRequest } from '../actions'
import type { ItemChoice } from '../data'

export interface RequestRow {
  item: string
  uom: string
  qty: string
  note: string
}

interface Props {
  business: string
  outlet: string
  /** Terisi saat mengubah draf. */
  request: string | null
  items: ItemChoice[]
  /** Tanggal usaha outlet hari ini, untuk menandai tanggal mundur. */
  today: string
  initial?: { rows: RequestRow[]; needDate: string; note: string }
}

const blank = { item: '', uom: '', qty: '', note: '' }

/** Formulir Store Request: hanya item dari Item Master; simpan draf atau ajukan. */
export function RequestForm({ business, outlet, request, items, today, initial }: Props) {
  const router = useRouter()
  const [rows, setRows] = useState(() => (initial?.rows ?? [blank]).map((r, key) => ({ ...r, key })))
  const [needDate, setNeedDate] = useState(initial?.needDate ?? '')
  const [note, setNote] = useState(initial?.note ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saving, save] = useTransition()
  const past = needDate !== '' && needDate < today
  const next = rows.reduce((max, r) => Math.max(max, r.key), 0) + 1
  const patch = (key: number, change: Partial<RequestRow>) => setRows(list => list.map(r => (r.key === key ? { ...r, ...change } : r)))

  function submit(send: boolean) {
    setError(null)
    const filled = rows.filter(r => r.item || r.qty)
    if (filled.length === 0) return setError('Isi minimal satu baris.')
    const lines = filled.map(r => ({ item_id: r.item, uom_id: r.uom, qty: Number(r.qty.replace(',', '.')), note: r.note }))
    const bad = lines.findIndex(l => !l.item_id || !(l.qty > 0))
    if (bad >= 0) return setError(`Baris ${bad + 1}: pilih item dan isi jumlah lebih dari nol.`)
    save(async () => {
      const result = await saveRequest(business, outlet, request, lines, needDate, note, send)
      if (!result.ok) return setError(result.message)
      router.push(`/usaha/${business}/pembelian/permintaan/${result.id}`)
      router.refresh()
    })
  }

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-md border border-line bg-surface-200 p-4">
        {rows.map((row, index) => {
          const item = items.find(i => i.id === row.item)
          return (
            <div key={row.key} className="grid gap-3 border-b border-line pb-3 sm:grid-cols-[1fr_7rem_9rem_1fr_auto] sm:items-end">
              <Select
                label={`Item Baris ${index + 1}`}
                name={`item-${row.key}`}
                placeholder="Pilih Item"
                defaultValue={row.item}
                options={items.map(i => ({ value: i.id, label: i.label }))}
                onChange={value => patch(row.key, { item: value, uom: items.find(i => i.id === value)?.defaultUom ?? '' })}
              />
              <label className="block">
                Jumlah
                <input className="field" inputMode="decimal" value={row.qty} onChange={e => patch(row.key, { qty: e.target.value })} />
              </label>
              <Select
                // Dipasang ulang saat item berganti, supaya satuan bawaannya ikut terpilih.
                key={`${row.key}-${row.item}`}
                label="Satuan"
                name={`uom-${row.key}-${row.item}`}
                defaultValue={row.uom}
                options={item?.uoms ?? [{ value: '', label: '—' }]}
                onChange={value => patch(row.key, { uom: value })}
              />
              <label className="block">
                Keterangan
                <input className="field" maxLength={140} value={row.note} onChange={e => patch(row.key, { note: e.target.value })} />
              </label>
              <button
                type="button"
                className="btn btn-ghost btn-icon tip tip-left"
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
        <button type="button" className="btn" onClick={() => setRows(list => [...list, { ...blank, key: next }])}>
          <Plus className="size-4" />
          Tambah Baris
        </button>
        <p className="hint">Barang belum ada di daftar? Minta pemegang izin Kelola Item Master menambahkannya lebih dulu.</p>
        <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
          <label className="block">
            Dibutuhkan Tanggal {past && <PastDateIcon label="Tanggal sudah lewat" />}
            <input className="field" type="date" value={needDate} onChange={e => setNeedDate(e.target.value)} />
            {past && <span className="hint block">Tanggal ini sudah lewat.</span>}
          </label>
          <label className="block">
            Catatan
            <input className="field" value={note} maxLength={280} onChange={e => setNote(e.target.value)} />
          </label>
        </div>
      </section>
      {error && (
        <p role="alert" className="small flex items-start gap-2 text-error">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={saving} onClick={() => submit(true)}>
          {saving ? 'Menyimpan…' : 'Ajukan'}
        </button>
        <button type="button" className="btn" disabled={saving} onClick={() => submit(false)}>
          Simpan Draf
        </button>
      </div>
    </div>
  )
}
