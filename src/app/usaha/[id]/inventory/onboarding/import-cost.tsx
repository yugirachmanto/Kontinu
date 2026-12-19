'use client'

import { CheckCircle2, Download, FileSpreadsheet, TriangleAlert, Upload } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { menuKindLabel } from '@/lib/bom'
import { readBomRows, readPriceRows, type BomMenu, type PriceRow } from '@/lib/cost-import'
import { formatBusinessDate } from '@/lib/shifts'
import { readXlsx } from '@/lib/xlsx-read'
import { importBoms, importPrices, type ImportOutcome } from './actions'

const maxBytes = 5 * 1024 * 1024

interface Props {
  business: string
  mode: 'harga' | 'bom'
  today: string
  earliest: string
  /** Boleh menyetujui BoM langsung (pemilik atau manager). */
  canApprove: boolean
}

/** Impor Harga Awal atau BoM dari Excel: dibaca di browser, diperiksa, lalu disimpan sekaligus. */
export function ImportCost({ business, mode, today, earliest, canApprove }: Props) {
  const [file, setFile] = useState<string | null>(null)
  const [prices, setPrices] = useState<PriceRow[] | null>(null)
  const [menus, setMenus] = useState<BomMenu[] | null>(null)
  const [problems, setProblems] = useState<string[]>([])
  const [skipped, setSkipped] = useState(0)
  const [approveNow, setApproveNow] = useState(false)
  const [from, setFrom] = useState(today)
  const [result, setResult] = useState<ImportOutcome | null>(null)
  const [saving, save] = useTransition()
  const base = `/usaha/${business}/inventory/onboarding`
  const label = mode === 'harga' ? 'Harga Awal' : 'BoM'

  async function read(input: HTMLInputElement) {
    const chosen = input.files?.[0]
    input.value = ''
    if (!chosen) return
    setFile(chosen.name)
    setResult(null)
    setPrices(null)
    setMenus(null)
    setProblems([])
    if (chosen.size > maxBytes) return setProblems(['Berkas lebih dari 5 MB. Pecah menjadi beberapa berkas.'])
    try {
      const rows = await readXlsx(new Uint8Array(await chosen.arrayBuffer()))
      if (mode === 'harga') {
        const r = readPriceRows(rows)
        if (r.rows.length > 2000) r.problems.push('Paling banyak 2.000 baris sekali impor. Pecah menjadi beberapa berkas.')
        setPrices(r.rows)
        setProblems(r.problems)
        setSkipped(r.skipped)
      } else {
        const r = readBomRows(rows)
        if (r.menus.length > 500) r.problems.push('Paling banyak 500 menu sekali impor. Pecah menjadi beberapa berkas.')
        setMenus(r.menus)
        setProblems(r.problems)
        setSkipped(r.skipped)
      }
    } catch (e) {
      setProblems([e instanceof Error ? e.message : 'Berkas tidak bisa dibaca.'])
    }
  }

  function run() {
    save(async () => {
      const r = mode === 'harga' ? await importPrices(business, prices ?? []) : await importBoms(business, menus ?? [], approveNow ? from : null)
      setResult(r)
      if (r.ok) {
        setPrices(null)
        setMenus(null)
      }
    })
  }

  const count = mode === 'harga' ? (prices?.length ?? 0) : (menus?.length ?? 0)
  const ready = count > 0 && problems.length === 0

  if (result?.ok) {
    return (
      <div className="space-y-4 rounded-lg border border-line bg-surface-200 px-4 py-8 text-center">
        <CheckCircle2 className="mx-auto size-8 text-brand" />
        <p className="font-semibold">Impor selesai</p>
        <p className="small mx-auto max-w-lg text-ink-muted">{result.message}</p>
        <div className="flex justify-center gap-2">
          <button type="button" className="btn" onClick={() => setResult(null)}>
            Impor Berkas Lain
          </button>
          <Link href={mode === 'bom' ? `/usaha/${business}/bom` : base} className="btn btn-primary">
            {mode === 'bom' ? 'Buka BoM' : 'Kembali ke Onboarding'}
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <section className="space-y-3 rounded-md border border-line bg-surface-200 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <FileSpreadsheet className="size-6 shrink-0 text-brand" />
          <div className="min-w-0 flex-1 basis-48">
            <h2 className="truncate font-semibold">{file ?? 'Belum Ada Berkas'}</h2>
            <p className="small text-ink-muted">
              {mode === 'harga'
                ? `Tanggal mundur boleh sampai ${formatBusinessDate(earliest)}. Baris tanpa Harga dilewati.`
                : 'Bahan per menu masuk sebagai draf versi baru. Menu yang punya draf lama akan menimpa draf itu.'}
            </p>
          </div>
          <a href={`${base}/templat/${mode}`} className="btn" download>
            <Download className="size-4" />
            Unduh Templat
          </a>
          <label className="btn cursor-pointer">
            <Upload className="size-4" />
            Unggah Excel
            <input type="file" accept=".xlsx" className="sr-only" onChange={e => void read(e.currentTarget)} />
          </label>
        </div>
      </section>

      {problems.length > 0 && (
        <section className="space-y-2 rounded-md border border-error/40 bg-error/5 p-4" aria-labelledby="masalah-impor">
          <h2 id="masalah-impor" className="flex items-center gap-2 font-semibold">
            <TriangleAlert className="size-4 text-error" />
            {problems.length} Masalah di Berkas
          </h2>
          <p className="small text-ink-muted">Perbaiki di Excel lalu unggah lagi. Belum ada yang tersimpan.</p>
          <ul className="small max-h-64 space-y-1 overflow-y-auto">
            {problems.map(p => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </section>
      )}

      {ready && (
        <section className="space-y-3">
          <div>
            <h2 className="heading">{mode === 'harga' ? `${count} Harga Siap Disimpan` : `${count} Menu Siap Diimpor`}</h2>
            <p className="small text-ink-muted">
              {skipped > 0 ? `${skipped} baris kosong dilewati. ` : ''}Kode item, satuan, dan menu diperiksa lagi saat disimpan; satu kegagalan
              membatalkan semuanya.
            </p>
          </div>
          <div className="overflow-x-auto rounded-md border border-line">
            <table className="data-table w-full">
              <thead>
                {mode === 'harga' ? (
                  <tr>
                    <th>Kode Item</th>
                    <th>Satuan</th>
                    <th className="text-right">Harga</th>
                    <th>Mulai Berlaku</th>
                  </tr>
                ) : (
                  <tr>
                    <th>Menu</th>
                    <th>Jenis</th>
                    <th className="text-right">Bahan</th>
                  </tr>
                )}
              </thead>
              <tbody>
                {mode === 'harga'
                  ? (prices ?? []).slice(0, 50).map(r => (
                      <tr key={r.line}>
                        <td className="font-mono">{r.code}</td>
                        <td>{r.uom}</td>
                        <td className="text-right tabular-nums">{r.price.toLocaleString('id-ID')}</td>
                        <td>{formatBusinessDate(r.starts ?? today)}</td>
                      </tr>
                    ))
                  : (menus ?? []).slice(0, 50).map(m => (
                      <tr key={m.menu}>
                        <td>{m.menu}</td>
                        <td>{menuKindLabel(m.kind)}</td>
                        <td className="text-right tabular-nums">{m.lines.length}</td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
          {count > 50 && <p className="hint">Menampilkan 50 pertama dari {count}.</p>}

          {mode === 'bom' && canApprove && (
            <div className="space-y-2 rounded-md border border-line bg-surface-200 p-4">
              <label className="flex cursor-pointer items-center gap-3">
                <input type="checkbox" className="check" checked={approveNow} onChange={e => setApproveNow(e.target.checked)} />
                Setujui semua sekaligus
              </label>
              {approveNow ? (
                <label className="block w-48">
                  Mulai Berlaku
                  <input className="field" type="date" value={from} min={earliest} onChange={e => setFrom(e.target.value)} required />
                </label>
              ) : (
                <p className="hint">Tanpa ini, BoM masuk sebagai draf dan disetujui di layar BoM.</p>
              )}
            </div>
          )}

          {result && !result.ok && (
            <p role="alert" className="small text-error">
              {result.message}
            </p>
          )}
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary" disabled={saving || (approveNow && !from)} onClick={run}>
              {saving ? 'Menyimpan…' : `Simpan ${label}`}
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
