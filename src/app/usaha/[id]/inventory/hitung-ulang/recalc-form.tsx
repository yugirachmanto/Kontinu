'use client'

import { CheckCircle2, TriangleAlert } from 'lucide-react'
import { useState, useTransition } from 'react'
import { Select } from '@/components/select'
import { formatRupiah } from '@/lib/menu'
import { formatBusinessDate } from '@/lib/shifts'
import { recalcCost, type RecalcResult } from './actions'

interface Props {
  business: string
  outlets: { id: string; name: string }[]
  today: string
  earliest: string
  /** Awal rentang awal: hari pertama dengan baris tanpa HPP, bila ada. */
  defaultFrom: string
}

/** Hitung Ulang HPP (pemilik): pilih outlet dan tanggal, lihat dulu apa yang berubah, lalu terapkan. */
export function RecalcForm({ business, outlets, today, earliest, defaultFrom }: Props) {
  const [outlet, setOutlet] = useState('')
  const [from, setFrom] = useState(defaultFrom)
  const [to, setTo] = useState(today)
  const [overwrite, setOverwrite] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [preview, setPreview] = useState<RecalcResult | null>(null)
  const [done, setDone] = useState<RecalcResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, run] = useTransition()
  const params = { outlet: outlet || null, from, to, overwrite }

  const stale = () => {
    setPreview(null)
    setDone(null)
    setError(null)
    setConfirmed(false)
  }

  function check() {
    stale()
    run(async () => {
      const r = await recalcCost(business, params.outlet, from, to, overwrite, false)
      if (r.ok) setPreview(r.result)
      else setError(r.message)
    })
  }
  function apply() {
    run(async () => {
      const r = await recalcCost(business, params.outlet, from, to, overwrite, true)
      if (r.ok) {
        setPreview(null)
        setDone(r.result)
      } else setError(r.message)
    })
  }

  const valid = Boolean(from && to && from <= to)
  const diff = preview ? preview.cost_after - preview.cost_before : 0

  return (
    <div className="space-y-6">
      <section className="space-y-4 rounded-md border border-line bg-surface-200 p-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <Select
            label="Outlet"
            name="outlet"
            defaultValue=""
            options={[{ value: '', label: 'Semua Outlet' }, ...outlets.map(o => ({ value: o.id, label: o.name }))]}
            onChange={value => {
              setOutlet(value)
              stale()
            }}
          />
          <label className="block">
            Dari Tanggal
            <input
              className="field"
              type="date"
              value={from}
              min={earliest}
              max={today}
              onChange={e => {
                setFrom(e.target.value)
                stale()
              }}
            />
          </label>
          <label className="block">
            Sampai Tanggal
            <input
              className="field"
              type="date"
              value={to}
              min={earliest}
              max={today}
              onChange={e => {
                setTo(e.target.value)
                stale()
              }}
            />
          </label>
        </div>
        <div className="space-y-2">
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="radio"
              name="mode"
              className="check mt-1"
              checked={!overwrite}
              onChange={() => {
                setOverwrite(false)
                stale()
              }}
            />
            <span>
              Isi yang Masih Kosong
              <span className="hint block">Hanya baris penjualan tanpa HPP yang kini bisa dihitung. HPP yang sudah ada tidak berubah.</span>
            </span>
          </label>
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="radio"
              name="mode"
              className="check mt-1"
              checked={overwrite}
              onChange={() => {
                setOverwrite(true)
                stale()
              }}
            />
            <span>
              Timpa Semua
              <span className="hint block">
                Semua baris dihitung ulang dengan BoM, harga, dan biaya tidak langsung yang berlaku sekarang. Angka HPP lama hilang dari laporan;
                riwayatnya tercatat.
              </span>
            </span>
          </label>
        </div>
        <p className="hint">
          Rentang paling lama 93 hari. Paling awal {formatBusinessDate(earliest)}; sebelum itu periodenya sudah dikunci. Hanya hari yang sudah
          di-Settlement.
        </p>
        <button type="button" className="btn" disabled={busy || !valid} onClick={check}>
          {busy && !preview ? 'Memeriksa…' : 'Lihat Dulu'}
        </button>
      </section>

      {error && (
        <p role="alert" className="small flex items-start gap-2 text-error">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}

      {done && (
        <div className="space-y-2 rounded-lg border border-line bg-surface-200 px-4 py-6 text-center">
          <CheckCircle2 className="mx-auto size-8 text-brand" />
          <p className="font-semibold">{done.lines_changed} baris penjualan dihitung ulang</p>
          <p className="small text-ink-muted">
            HPP {formatRupiah(done.cost_before)} menjadi {formatRupiah(done.cost_after)}. Ringkasan Settlement hari yang berubah sudah diperbarui.
            {done.lines_still_open > 0 ? ` ${done.lines_still_open} baris masih tanpa HPP karena BoM atau harganya belum lengkap.` : ''}
          </p>
        </div>
      )}

      {preview && (
        <section className="space-y-3">
          <div>
            <h2 className="heading">{preview.lines_changed === 0 ? 'Tidak Ada yang Berubah' : `${preview.lines_changed} Baris Akan Berubah`}</h2>
            <p className="small text-ink-muted">
              {preview.lines_changed > 0 && (
                <>
                  HPP {formatRupiah(preview.cost_before)} menjadi {formatRupiah(preview.cost_after)} ({diff >= 0 ? '+' : '−'}
                  {formatRupiah(Math.abs(diff))}).{' '}
                </>
              )}
              {preview.lines_still_open > 0
                ? `${preview.lines_still_open} baris tetap tanpa HPP: lengkapi harga awal atau BoM menunya dulu.`
                : preview.lines_changed === 0
                  ? 'Semua baris sudah punya HPP, atau BoM dan harganya belum lengkap.'
                  : ''}
            </p>
          </div>
          {preview.days.length > 0 && (
            <div className="overflow-x-auto rounded-md border border-line">
              <table className="data-table w-full">
                <thead>
                  <tr>
                    <th>Tanggal</th>
                    <th>Outlet</th>
                    <th className="text-right">Berubah</th>
                    <th className="text-right">Tetap Kosong</th>
                    <th className="text-right">HPP Sebelum</th>
                    <th className="text-right">HPP Sesudah</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.days.map(d => (
                    <tr key={`${d.date}-${d.outlet_id}`}>
                      <td>{formatBusinessDate(d.date)}</td>
                      <td>{d.outlet}</td>
                      <td className="text-right tabular-nums">{d.changed}</td>
                      <td className="text-right tabular-nums">{d.still_open}</td>
                      <td className="text-right tabular-nums">{formatRupiah(d.cost_before)}</td>
                      <td className="text-right tabular-nums">{formatRupiah(d.cost_after)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {preview.lines_changed > 0 && (
            <div className="space-y-3">
              {overwrite && (
                <label className="flex cursor-pointer items-start gap-3">
                  <input type="checkbox" className="check mt-1" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
                  <span>Saya paham HPP yang sudah ada akan diganti dan laporan hari-hari itu ikut berubah.</span>
                </label>
              )}
              <button type="button" className="btn btn-primary" disabled={busy || (overwrite && !confirmed)} onClick={apply}>
                {busy ? 'Menghitung…' : 'Hitung Ulang HPP'}
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
