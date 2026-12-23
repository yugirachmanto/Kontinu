'use client'

import { CheckCircle2, Plus, TriangleAlert, X } from 'lucide-react'
import { useState, useTransition } from 'react'
import { Select } from '@/components/select'
import { postAdjusting } from '../../actions'

interface Option {
  value: string
  label: string
}

interface Row {
  key: number
  unit: string
  account: string
  debit: string
  credit: string
  memo: string
}

const blank = (key: number, unit = ''): Row => ({ key, unit, account: '', debit: '', credit: '', memo: '' })
const number = (value: string) => Number(value.replace(/\./g, '').replace(',', '.')) || 0
const rupiah = new Intl.NumberFormat('id-ID')

/** Formulir Adjusting Journal: tanggal di bulan Final, keterangan, alasan, dan baris debit atau kredit yang seimbang. */
export function AdjustingForm({ business, before, accounts, units }: { business: string; before: string; accounts: Option[]; units: Option[] }) {
  const [date, setDate] = useState('')
  const [memo, setMemo] = useState('')
  const [why, setWhy] = useState('')
  const [rows, setRows] = useState<Row[]>([blank(1, units[0]?.value), blank(2, units[0]?.value)])
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [saving, save] = useTransition()
  const next = rows.reduce((max, r) => Math.max(max, r.key), 0) + 1
  const patch = (key: number, change: Partial<Row>) => setRows(list => list.map(r => (r.key === key ? { ...r, ...change } : r)))
  const debit = rows.reduce((n, r) => n + number(r.debit), 0)
  const credit = rows.reduce((n, r) => n + number(r.credit), 0)

  function submit() {
    setError(null)
    setDone(false)
    if (!date || date >= before) return setError(`Isi tanggal di bulan yang sudah Final (sebelum ${before}).`)
    const used = rows.filter(r => r.account || r.debit || r.credit)
    if (used.length < 2) return setError('Isi minimal dua baris.')
    const bad = used.findIndex(r => !r.account || !r.unit || number(r.debit) > 0 === number(r.credit) > 0)
    if (bad >= 0) return setError(`Baris ${bad + 1}: pilih outlet dan akun, lalu isi debit atau kredit saja.`)
    if (debit !== credit) return setError('Debit dan kredit belum seimbang.')
    save(async () => {
      const r = await postAdjusting(
        business,
        date,
        memo,
        why,
        used.map(l => ({ unit_id: l.unit, account_id: l.account, debit: number(l.debit), credit: number(l.credit), memo: l.memo })),
      )
      if (!r.ok) return setError(r.message)
      setDone(true)
      setMemo('')
      setWhy('')
      setRows([blank(next, units[0]?.value), blank(next + 1, units[0]?.value)])
    })
  }

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-md border border-line bg-surface-200 p-4">
        <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
          <label className="block">
            Tanggal Jurnal
            <input className="field" type="date" value={date} max={before} onChange={e => setDate(e.target.value)} />
          </label>
          <label className="block">
            Keterangan
            <input className="field" value={memo} maxLength={280} onChange={e => setMemo(e.target.value)} />
          </label>
        </div>
        <label className="block">
          Alasan Koreksi
          <input className="field" value={why} maxLength={280} onChange={e => setWhy(e.target.value)} />
          <span className="hint">Wajib. Dicatat bersama jurnal dan tidak bisa diubah.</span>
        </label>
      </section>

      <section className="space-y-3 rounded-md border border-line bg-surface-200 p-4">
        {rows.map((row, index) => (
          <div key={row.key} className="grid gap-3 lg:grid-cols-[11rem_1fr_8rem_8rem_auto] lg:items-end">
            <Select
              label={`Outlet Baris ${index + 1}`}
              name={`unit-${row.key}`}
              defaultValue={row.unit}
              options={units}
              onChange={value => patch(row.key, { unit: value })}
            />
            <Select
              label="Akun"
              name={`account-${row.key}`}
              placeholder="Pilih Akun"
              defaultValue={row.account}
              options={accounts}
              onChange={value => patch(row.key, { account: value })}
            />
            <label className="block">
              Debit
              <input
                className="field text-right"
                inputMode="decimal"
                value={row.debit}
                onChange={e => patch(row.key, { debit: e.target.value, credit: '' })}
              />
            </label>
            <label className="block">
              Kredit
              <input
                className="field text-right"
                inputMode="decimal"
                value={row.credit}
                onChange={e => patch(row.key, { credit: e.target.value, debit: '' })}
              />
            </label>
            <button
              type="button"
              className="btn btn-ghost btn-icon tip"
              data-tip="Hapus Baris"
              aria-label="Hapus Baris"
              disabled={rows.length <= 2}
              onClick={() => setRows(list => list.filter(r => r.key !== row.key))}
            >
              <X className="size-4" />
            </button>
          </div>
        ))}
        <button type="button" className="btn" onClick={() => setRows(list => [...list, blank(next, units[0]?.value)])}>
          <Plus className="size-4" />
          Tambah Baris
        </button>
        <p className={`small tabular-nums ${debit === credit && debit > 0 ? 'text-brand-strong' : 'text-ink-muted'}`}>
          Debit Rp {rupiah.format(debit)} · Kredit Rp {rupiah.format(credit)}
          {debit !== credit && ` · Selisih Rp ${rupiah.format(Math.abs(debit - credit))}`}
        </p>
      </section>

      {error && (
        <p role="alert" className="small flex items-start gap-2 text-error">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
      {done && (
        <p role="status" className="small flex items-start gap-2 text-brand">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
          Adjusting Journal tersimpan. Versi bulan itu naik satu.
        </p>
      )}
      <button type="button" className="btn btn-primary" disabled={saving} onClick={submit}>
        {saving ? 'Menyimpan…' : 'Posting Adjusting Journal'}
      </button>
    </div>
  )
}
