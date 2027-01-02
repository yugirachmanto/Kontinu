'use client'

import { CheckCircle2, TriangleAlert } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { parseAmount } from '@/lib/receiving'
import { formatQty, toStockQty, type CountUnit } from '@/lib/stock'
import { decideCount, saveCount } from '../../actions'

interface Props {
  business: string
  outlet: string
  count: string | null
  opening: boolean
  items: { id: string; label: string; uom: string; units: CountUnit[] }[]
  initial: Record<string, string>
  note: string
  /** Draf milik orang lain: tidak bisa diubah di sini. */
  resumable: boolean
  /** Saldo Awal: harga per satuan stok bisa diisi (hanya sebelum ada GR atau pemakaian). */
  priced: boolean
  initialPrices: Record<string, string>
  /** Jam hitung tersimpan per item, sudah diformat dalam zona waktu outlet. */
  countedAt: Record<string, string>
}

/** Isi hasil hitung per item (stok sistem sengaja tidak ditampilkan), simpan sebagai draf, lalu ajukan. */
export function CountForm({ business, outlet, count, opening, items, initial, note: initialNote, resumable, priced, initialPrices, countedAt }: Props) {
  const router = useRouter()
  const [values, setValues] = useState<Record<string, string>>(initial)
  const [prices, setPrices] = useState<Record<string, string>>(initialPrices)
  const [note, setNote] = useState(initialNote)
  // Satuan beli yang dipilih untuk mengisi; kosong = satuan stok.
  const [units, setUnits] = useState<Record<string, string>>({})
  // Kapan jumlah diisi (dikirim sebagai lamanya, sehingga jam perangkat tidak berpengaruh) dan jam yang dikoreksi.
  const [filled, setFilled] = useState<Record<string, number>>({})
  const [times, setTimes] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [busy, run] = useTransition()
  const label = opening ? 'Stock Awal' : 'Opname'

  const factorOf = (item: Props['items'][number]) => item.units.find(u => u.name === units[item.id])?.factor ?? 1

  function lines() {
    const out: { item_id: string; qty: number; price?: number; ago?: number; counted_local?: string }[] = []
    for (const item of items) {
      const raw = (values[item.id] ?? '').trim()
      if (raw === '') continue
      const qty = parseAmount(raw)
      if (!Number.isFinite(qty) || qty < 0) {
        setError(`${item.label}: isi jumlah hitung, nol atau lebih.`)
        return null
      }
      const rawPrice = priced ? (prices[item.id] ?? '').trim() : ''
      const price = rawPrice ? parseAmount(rawPrice) : undefined
      if (price !== undefined && !(price > 0)) {
        setError(`${item.label}: harga harus lebih dari nol, atau dikosongkan.`)
        return null
      }
      const custom = times[item.id]
      const since = filled[item.id]
      out.push({
        item_id: item.id,
        qty: toStockQty(qty, factorOf(item)),
        price,
        counted_local: custom || undefined,
        ago: !custom && since ? Math.round((Date.now() - since) / 1000) : undefined,
      })
    }
    return out
  }

  function go(step: 'save' | 'submit' | 'cancel') {
    setError(null)
    setInfo(null)
    run(async () => {
      if (step === 'cancel') {
        if (!count) return
        const r = await decideCount(business, outlet, count, 'cancel')
        if (!r.ok) return setError(r.message)
        setValues({})
        setPrices({})
        setUnits({})
        setFilled({})
        setTimes({})
        setNote('')
        return router.refresh()
      }
      const body = lines()
      if (!body) return
      if (step === 'submit' && body.length === 0) return setError('Isi hasil hitung minimal satu item.')
      const saved = await saveCount(business, outlet, count, body, note)
      if (!saved.ok) return setError(saved.message)
      if (step === 'submit') {
        const r = await decideCount(business, outlet, saved.id!, 'submit')
        if (!r.ok) return setError(r.message)
      } else setInfo('Draf tersimpan.')
      setFilled({})
      setTimes({})
      router.refresh()
    })
  }

  if (items.length === 0) {
    return <p className="small text-ink-muted">Belum ada item yang bisa dihitung di outlet ini. Item yang langsung dibebankan tidak distok.</p>
  }
  if (resumable) {
    return (
      <p className="small text-ink-muted">
        Ada draf {label} dari anggota lain di outlet ini. Draf itu hanya bisa diubah dan diajukan oleh penghitungnya.
      </p>
    )
  }

  return (
    <section className="space-y-4 rounded-md border border-line bg-surface-200 p-4">
      <h2 className="heading">{count ? `Draf ${label}` : `${label} Baru`}</h2>
      <p className="small text-ink-muted">Isi jumlah yang Anda hitung. Item yang dikosongkan tidak ikut dihitung dan stoknya tidak berubah.</p>
      {priced && (
        <p className="small text-ink-muted">Harga menjadi Saldo Awal harga rata-rata. Bila dikosongkan, dipakai harga awal item.</p>
      )}
      <div className="overflow-x-auto rounded-md border border-line">
        <table className="data-table w-full">
          <thead>
            <tr>
              <th>Item</th>
              <th className="w-40">Hitung</th>
              <th>Satuan</th>
              {priced && <th className="w-48">Harga per Satuan (Rp)</th>}
            </tr>
          </thead>
          <tbody>
            {items.map(item => (
              <tr key={item.id}>
                <td>{item.label}</td>
                <td>
                  <input
                    className="field mt-0"
                    inputMode="decimal"
                    aria-label={`Hitung ${item.label}`}
                    value={values[item.id] ?? ''}
                    onChange={e => {
                      setValues(v => ({ ...v, [item.id]: e.target.value }))
                      setFilled(v => ({ ...v, [item.id]: Date.now() }))
                    }}
                  />
                  {item.units.length > 0 && (
                    <div role="group" aria-label={`Satuan hitung ${item.label}`} className="mt-1 flex flex-wrap gap-1">
                      {['', ...item.units.map(u => u.name)].map(name => (
                        <button
                          key={name}
                          type="button"
                          className={`tag ${(units[item.id] ?? '') === name ? 'tag-ok' : ''}`}
                          aria-pressed={(units[item.id] ?? '') === name}
                          onClick={() => setUnits(v => ({ ...v, [item.id]: name }))}
                        >
                          {name || item.uom}
                        </button>
                      ))}
                    </div>
                  )}
                  {factorOf(item) !== 1 && (values[item.id] ?? '').trim() !== '' && parseAmount(values[item.id]!.trim()) >= 0 && (
                    <span className="hint block">
                      = {formatQty(toStockQty(parseAmount(values[item.id]!.trim()), factorOf(item)))} {item.uom}
                    </span>
                  )}
                  {(values[item.id] ?? '').trim() !== '' &&
                    (times[item.id] !== undefined ? (
                      <input
                        className="field"
                        type="datetime-local"
                        aria-label={`Jam hitung ${item.label}`}
                        value={times[item.id]}
                        onChange={e => setTimes(v => ({ ...v, [item.id]: e.target.value }))}
                      />
                    ) : (
                      <span className="hint block">
                        {filled[item.id] ? 'Jam hitung: saat diisi' : countedAt[item.id] ? `Dihitung ${countedAt[item.id]}` : ''}{' '}
                        <button type="button" className="font-semibold text-brand" onClick={() => setTimes(v => ({ ...v, [item.id]: '' }))}>
                          Ubah Jam
                        </button>
                      </span>
                    ))}
                </td>
                <td>{units[item.id] || item.uom}</td>
                {priced && (
                  <td>
                    <input
                      className="field mt-0"
                      inputMode="decimal"
                      aria-label={`Harga ${item.label}`}
                      value={prices[item.id] ?? ''}
                      onChange={e => setPrices(v => ({ ...v, [item.id]: e.target.value }))}
                    />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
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
      {info && (
        <p role="status" className="small flex items-start gap-2 text-brand">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
          {info}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" disabled={busy} onClick={() => go('save')}>
          Simpan Draf
        </button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => go('submit')}>
          {busy ? 'Memproses…' : `Ajukan ${label}`}
        </button>
        {count && (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => go('cancel')}>
            Batalkan Draf
          </button>
        )}
      </div>
    </section>
  )
}
