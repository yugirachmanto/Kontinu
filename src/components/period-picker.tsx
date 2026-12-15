'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Select } from '@/components/select'
import { periodName, periods, type Period } from '@/lib/dashboard'

/**
 * Pilihan periode Ringkasan dalam satu dropdown. Kolom tanggal hanya muncul untuk Rentang Tanggal,
 * supaya di layar HP saringan tetap satu baris.
 */
export function PeriodPicker({
  base,
  period,
  from,
  to,
  today,
  fallback = 'hari-ini',
}: {
  base: string
  period: Period
  from: string
  to: string
  today: string
  /** Periode bila alamat tanpa ?periode (Ringkasan: Hari Ini, Laporan: Bulan Ini). */
  fallback?: Period
}) {
  const router = useRouter()
  const [custom, setCustom] = useState(period === 'rentang')

  function change(value: string) {
    if (value === 'rentang') {
      setCustom(true)
      return
    }
    setCustom(false)
    router.push(value === fallback ? base : `${base}?periode=${value}`, { scroll: false })
  }

  return (
    <div className="space-y-3">
      <div className="w-full sm:w-60">
        <Select
          key={period}
          label="Periode"
          name="periode-pilihan"
          defaultValue={period}
          onChange={change}
          options={[...periods.map(p => ({ value: p, label: periodName[p] })), { value: 'rentang', label: 'Rentang Tanggal' }]}
        />
      </div>
      {custom && (
        <form method="get" action={base} className="grid grid-cols-2 items-end gap-2 sm:flex sm:flex-wrap">
          <input type="hidden" name="periode" value="rentang" />
          <label className="small min-w-0">
            Dari
            <input type="date" name="dari" className="field w-full sm:w-44" defaultValue={from} max={today} required />
          </label>
          <label className="small min-w-0">
            Sampai
            <input type="date" name="sampai" className="field w-full sm:w-44" defaultValue={to} max={today} required />
          </label>
          <button className="btn btn-primary col-span-2 sm:col-span-1">Tampilkan</button>
        </form>
      )}
    </div>
  )
}
