'use client'

import { TriangleAlert } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { Select } from '@/components/select'
import { formatDay, rupiah } from '@/lib/purchasing'
import { createOrder } from '../../actions'
import { PriceHint, type AveragePrice, type LastPrice } from './price-hint'

export interface QueueLine {
  id: string
  request: string
  needDate: string | null
  name: string
  note: string | null
  /** Sisa yang belum dipesan, ditulis dalam satuan Store Request. */
  requested: string
  uoms: { value: string; label: string }[]
  uom: string
  qty: string
  /** Harga PO terakhir per satuan, bila ada. */
  prices: Record<string, LastPrice>
  /** Rata-rata pembelian atau Harga Awal per satuan. */
  averages: Record<string, AveragePrice>
}

const number = (value: string) => Number(value.replace(/\./g, '').replace(',', '.'))
const priceText = (value: number | undefined) => (value === undefined ? '' : String(value).replace('.', ','))

/** Antrean baris Store Request yang disetujui; pilih baris, isi jumlah dan harga, jadikan satu PO. */
export function OrderForm({ business, outlet, vendors, queue }: { business: string; outlet: string; vendors: { value: string; label: string }[]; queue: QueueLine[] }) {
  const router = useRouter()
  const [vendor, setVendor] = useState('')
  const [rows, setRows] = useState(() => queue.map(l => ({ id: l.id, picked: false, uom: l.uom, qty: l.qty, price: priceText(l.prices[l.uom]?.price) })))
  const [needDate, setNeedDate] = useState('')
  const [note, setNote] = useState('')
  const [includeTax, setIncludeTax] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, save] = useTransition()
  const patch = (id: string, change: Partial<(typeof rows)[number]>) => setRows(list => list.map(r => (r.id === id ? { ...r, ...change } : r)))
  const picked = rows.filter(r => r.picked)
  const total = picked.reduce((sum, r) => sum + (Number(r.qty.replace(',', '.')) || 0) * (number(r.price) || 0), 0)

  function submit() {
    setError(null)
    if (!vendor) return setError('Pilih vendor.')
    if (picked.length === 0) return setError('Centang minimal satu barang.')
    const lines = picked.map(r => ({ request_line_id: r.id, uom_id: r.uom, qty: Number(r.qty.replace(',', '.')), price: number(r.price) }))
    const bad = lines.findIndex(l => !(l.qty > 0) || !(l.price > 0))
    if (bad >= 0) return setError(`Barang ke-${bad + 1} yang dicentang: isi jumlah dan harga lebih dari nol.`)
    save(async () => {
      const result = await createOrder(business, outlet, vendor, lines, needDate, note, includeTax)
      if (!result.ok) return setError(result.message)
      router.push(`/usaha/${business}/pembelian/po/${result.id}`)
      router.refresh()
    })
  }

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-md border border-line bg-surface-200 p-4">
        <Select label="Vendor" name="vendor" placeholder="Pilih Vendor" defaultValue={vendor} options={vendors} onChange={setVendor} />
        <ul className="divide-y divide-line">
          {queue.map((line, index) => {
            const row = rows[index]!
            return (
              <li key={line.id} className="space-y-2 py-3">
                <label className="flex cursor-pointer items-start gap-3">
                  <input type="checkbox" className="check mt-1" checked={row.picked} onChange={e => patch(line.id, { picked: e.target.checked })} />
                  <span>
                    <span className="block font-semibold">{line.name}</span>
                    <span className="small text-ink-muted">
                      {line.request} · sisa {line.requested}
                      {line.needDate && ` · dibutuhkan ${formatDay(line.needDate)}`}
                      {line.note && ` · ${line.note}`}
                    </span>
                  </span>
                </label>
                {row.picked && (
                  <div className="grid gap-3 sm:grid-cols-[8rem_10rem_15rem]">
                    <label className="block">
                      Jumlah
                      <input className="field" inputMode="decimal" value={row.qty} onChange={e => patch(line.id, { qty: e.target.value })} />
                    </label>
                    <Select
                      label="Satuan"
                      name={`uom-${line.id}`}
                      defaultValue={row.uom}
                      options={line.uoms}
                      onChange={uom => patch(line.id, { uom, price: priceText(line.prices[uom]?.price) })}
                    />
                    <div className="flex items-end gap-1">
                      <label className="block min-w-0 flex-1">
                        Harga per Satuan (Rp)
                        <input className="field" inputMode="decimal" value={row.price} onChange={e => patch(line.id, { price: e.target.value })} />
                      </label>
                      <PriceHint
                        id={`saran-${line.id}`}
                        item={line.name}
                        unit={line.uoms.find(u => u.value === row.uom)?.label ?? ''}
                        last={line.prices[row.uom]}
                        average={line.averages[row.uom]}
                        onPick={price => patch(line.id, { price: priceText(price) })}
                      />
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
          <label className="block">
            Dikirim Tanggal
            <input className="field" type="date" value={needDate} onChange={e => setNeedDate(e.target.value)} />
          </label>
          <label className="block">
            Catatan untuk Vendor
            <input className="field" value={note} maxLength={280} onChange={e => setNote(e.target.value)} />
          </label>
        </div>
        <label className="flex cursor-pointer items-center gap-3">
          <input type="checkbox" className="check" checked={includeTax} onChange={e => setIncludeTax(e.target.checked)} />
          Harga Termasuk PPN
        </label>
        <p className="text-right font-semibold">
          Total <span className="font-mono">{rupiah(Math.round(total * 100) / 100)}</span>
        </p>
      </section>
      {error && (
        <p role="alert" className="small flex items-start gap-2 text-error">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
      <button type="button" className="btn btn-primary" disabled={saving} onClick={submit}>
        {saving ? 'Menyimpan…' : 'Buat PO'}
      </button>
    </div>
  )
}
