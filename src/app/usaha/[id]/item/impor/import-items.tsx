'use client'

import { CheckCircle2, FileSpreadsheet, TriangleAlert, Upload } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useMemo, useState, useTransition, type ReactNode } from 'react'
import { Select } from '@/components/select'
import {
  defaultMapping,
  findUnknowns,
  matchCategory,
  normalize,
  planImport,
  readItemRows,
  type CategoryRef,
  type ExistingItem,
  type ImportItem,
  type Mapping,
  type Named,
} from '@/lib/items'
import { readXlsx, type ReadCell } from '@/lib/xlsx-read'
import { importKey, type PendingImport } from '../excel-menu'
import { importItems, type ImportResult } from '../actions'

const maxBytes = 5 * 1024 * 1024

export function ImportItems({
  business,
  uoms,
  categories,
  existing,
}: {
  business: string
  uoms: Named[]
  categories: CategoryRef[]
  existing: ExistingItem[]
}) {
  const [file, setFile] = useState<string | null>(null)
  const [items, setItems] = useState<ImportItem[] | null>(null)
  const [error, setError] = useState('')
  const [mapping, setMapping] = useState<Mapping>({ uoms: {}, categories: {}, subcategories: {} })
  const [overwrite, setOverwrite] = useState(true)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [pending, start] = useTransition()
  const base = `/usaha/${business}/item`

  const unknowns = useMemo(() => (items ? findUnknowns(items, uoms, categories) : null), [items, uoms, categories])
  const plan = useMemo(
    () => (items ? planImport(items, mapping, { uoms, categories, existing }, overwrite) : null),
    [items, mapping, uoms, categories, existing, overwrite],
  )
  const existingCodes = useMemo(() => new Set(existing.map(e => e.code.toUpperCase())), [existing])
  const repeated = items?.filter(i => existingCodes.has(i.code.toUpperCase())).length ?? 0

  /** Baris dari Excel → item; masalah per baris ditandai di layar, masalah berkas jadi pesan. */
  function load(name: string, rows: ReadCell[][]) {
    setResult(null)
    setError('')
    try {
      const parsed = readItemRows(rows)
      if (parsed.error) throw new Error(parsed.error)
      if (!parsed.items.length) throw new Error('Tidak ada baris item di bawah kepala tabel.')
      if (parsed.items.length > 2000) throw new Error('Paling banyak 2.000 item sekali impor. Pecah menjadi beberapa berkas.')
      setItems(parsed.items)
      setMapping(defaultMapping(findUnknowns(parsed.items, uoms, categories)))
      setFile(name)
    } catch (e) {
      setItems(null)
      setFile(name)
      setError(e instanceof Error ? e.message : 'Berkas tidak bisa dibaca.')
    }
  }

  async function read(input: HTMLInputElement) {
    const chosen = input.files?.[0]
    input.value = ''
    if (!chosen) return
    if (chosen.size > maxBytes) {
      setItems(null)
      setFile(chosen.name)
      setError('Berkas lebih dari 5 MB. Pecah menjadi beberapa berkas.')
      return
    }
    try {
      load(chosen.name, await readXlsx(new Uint8Array(await chosen.arrayBuffer())))
    } catch (e) {
      setItems(null)
      setFile(chosen.name)
      setError(e instanceof Error ? e.message : 'Berkas tidak bisa dibaca.')
    }
  }

  // Berkas yang diunggah dari tombol Excel di Daftar Item: dibaca sekali, lalu dibuang.
  useEffect(() => {
    const key = importKey(business)
    const stored = sessionStorage.getItem(key)
    if (!stored) return
    sessionStorage.removeItem(key)
    try {
      const pending = JSON.parse(stored) as PendingImport
      if (pending.rows) load(pending.name, pending.rows)
      else {
        setFile(pending.name)
        setError(pending.error ?? 'Berkas tidak bisa dibaca.')
      }
    } catch {
      setError('Berkas tidak bisa dibaca. Unggah lagi.')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [business])

  function save() {
    if (!plan) return
    start(async () => {
      const r = await importItems(business, plan.payload)
      setResult(r)
      if (r.ok) setItems(null)
    })
  }

  const choose = (kind: keyof Mapping, key: string, value: string) => setMapping(m => ({ ...m, [kind]: { ...m[kind], [key]: value } }))
  const tops = categories.filter(c => !c.parent_id)

  if (result?.ok) {
    return (
      <div className="space-y-4 rounded-lg border border-line bg-surface-200 px-4 py-8 text-center">
        <CheckCircle2 className="mx-auto size-8 text-brand" />
        <p className="font-semibold">Impor selesai</p>
        <p className="small text-ink-muted">
          {result.created} item baru, {result.updated} item diperbarui{result.skipped ? `, ${result.skipped} dilewati` : ''}.
        </p>
        <div className="flex justify-center gap-2">
          <button type="button" className="btn" onClick={() => setResult(null)}>
            Impor Berkas Lain
          </button>
          <Link href={base} className="btn btn-primary">
            Lihat Item Master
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
              {file
                ? 'Periksa pemetaan dan pratinjau di bawah. Belum ada yang tersimpan.'
                : 'Pilih berkas Excel dari templat Kontinu. Item dengan beberapa satuan beli ditulis di beberapa baris dengan Kode Item yang sama.'}
            </p>
          </div>
          <label className="btn cursor-pointer">
            <Upload className="size-4" />
            {file ? 'Ganti Berkas' : 'Pilih Berkas'}
            <input
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              onChange={event => void read(event.currentTarget)}
            />
          </label>
        </div>
        {error && (
          <p role="alert" className="small text-error">
            {error}
          </p>
        )}
      </section>

      {items && plan && unknowns && (
        <>
          {(unknowns.uoms.length > 0 || unknowns.categories.length > 0 || unknowns.subcategories.length > 0) && (
            <section className="space-y-4 rounded-md border border-line bg-surface-200 p-4">
              <div>
                <h2 className="font-semibold">Petakan Nama yang Belum Ada</h2>
                <p className="small text-ink-muted">
                  Nama di berkas yang belum ada di Kontinu. Pilih padanannya bila sebenarnya sama (misalnya &quot;Gr&quot; = gram), atau biarkan
                  dibuat baru.
                </p>
              </div>
              {unknowns.uoms.length > 0 && (
                <MapGroup title="Satuan">
                  {unknowns.uoms.map(u => (
                    <MapRow key={u} from={u.toUpperCase()}>
                      <Select
                        label={`Padanan satuan ${u}`}
                        hideLabel
                        name={`uom-${normalize(u)}`}
                        defaultValue={mapping.uoms[normalize(u)] ?? 'new'}
                        onChange={v => choose('uoms', normalize(u), v)}
                        options={[{ value: 'new', label: `Buat Satuan "${u.toUpperCase()}"` }, ...uoms.map(x => ({ value: x.id, label: x.name }))]}
                      />
                    </MapRow>
                  ))}
                </MapGroup>
              )}
              {unknowns.categories.length > 0 && (
                <MapGroup title="Kategori">
                  {unknowns.categories.map(c => (
                    <MapRow key={c} from={c}>
                      <Select
                        label={`Padanan kategori ${c}`}
                        hideLabel
                        name={`cat-${normalize(c)}`}
                        defaultValue={mapping.categories[normalize(c)] ?? 'new'}
                        onChange={v => choose('categories', normalize(c), v)}
                        options={[{ value: 'new', label: `Buat Kategori "${c}"` }, ...tops.map(x => ({ value: x.id, label: x.name }))]}
                      />
                    </MapRow>
                  ))}
                </MapGroup>
              )}
              {unknowns.subcategories.length > 0 && (
                <MapGroup title="Subkategori">
                  {unknowns.subcategories.map(s => {
                    // Subkategori yang ada di bawah kategori tujuan (bila kategorinya sudah ada).
                    const choice = mapping.categories[normalize(s.category)]
                    const parent = matchCategory(s.category, categories, null) ?? (choice && choice !== 'new' ? choice : null)
                    const subs = parent ? categories.filter(c => c.parent_id === parent) : []
                    return (
                      <MapRow key={`${s.key}-${parent ?? ''}`} from={`${s.category} › ${s.name}`}>
                        <Select
                          label={`Padanan subkategori ${s.name}`}
                          hideLabel
                          name={`sub-${s.key}`}
                          defaultValue={mapping.subcategories[s.key] ?? 'new'}
                          onChange={v => choose('subcategories', s.key, v)}
                          options={[{ value: 'new', label: `Buat Subkategori "${s.name}"` }, ...subs.map(x => ({ value: x.id, label: x.name }))]}
                        />
                      </MapRow>
                    )
                  })}
                </MapGroup>
              )}
            </section>
          )}

          {repeated > 0 && (
            <section className="space-y-3 rounded-md border border-line bg-surface-200 p-4">
              <div>
                <h2 className="font-semibold">{repeated} Kode Sudah Ada</h2>
                <p className="small text-ink-muted">Item dengan kode yang sama di Item Master.</p>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:gap-6">
                <label className="flex cursor-pointer items-center gap-3">
                  <input type="radio" name="overwrite" className="check" checked={overwrite} onChange={() => setOverwrite(true)} />
                  Timpa dengan isi berkas
                </label>
                <label className="flex cursor-pointer items-center gap-3">
                  <input type="radio" name="overwrite" className="check" checked={!overwrite} onChange={() => setOverwrite(false)} />
                  Lewati, item lama tetap
                </label>
              </div>
              <p className="small text-ink-muted">
                Menimpa mengganti nama, kategori, dan status. Isi satuan beli yang berbeda disimpan sebagai isi baru mulai hari ini; isi lama tetap
                ada di riwayat.
              </p>
            </section>
          )}

          {plan.problems.length > 0 && (
            <section className="space-y-2 rounded-md border border-error/40 bg-error/5 p-4" aria-labelledby="masalah-impor">
              <h2 id="masalah-impor" className="flex items-center gap-2 font-semibold">
                <TriangleAlert className="size-4 text-error" />
                {plan.problems.length} Item Tidak Ikut Disimpan
              </h2>
              <p className="small text-ink-muted">Perbaiki di Excel lalu unggah lagi, atau simpan yang lain dulu.</p>
              <ul className="small max-h-64 space-y-1 overflow-y-auto">
                {plan.problems.map(p => (
                  <li key={p.code}>
                    <span className="font-mono font-semibold">{p.code}</span>: {p.messages.join(' ')}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="space-y-3">
            <h2 className="font-semibold">Pratinjau</h2>
            <div className="max-h-[28rem] overflow-auto rounded-md border border-line bg-surface-200">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Kode</th>
                    <th scope="col">Nama Item</th>
                    <th scope="col">Kategori</th>
                    <th scope="col">Satuan Stok</th>
                    <th scope="col">Satuan Beli</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item, i) => {
                    const problem = plan.problems.some(p => p.code === (item.code || `Baris ${item.lines[0]}`))
                    const known = existingCodes.has(item.code.toUpperCase())
                    const status = problem ? 'Bermasalah' : known ? (overwrite ? 'Ditimpa' : 'Dilewati') : 'Baru'
                    return (
                      <tr key={`${item.code}-${i}`} className={status === 'Dilewati' ? 'text-ink-muted' : ''}>
                        <td className="font-mono whitespace-nowrap">{item.code || '—'}</td>
                        <td>{item.name}</td>
                        <td>
                          {item.category}
                          {item.subcategory && <span className="small block text-ink-muted">{item.subcategory}</span>}
                        </td>
                        <td>{item.stockUom.toUpperCase()}</td>
                        <td className="small">
                          {item.purchase.map(p => (
                            <span key={p.line} className="block whitespace-nowrap">
                              1 {p.uom.toUpperCase()} = {p.factor ?? '?'} {item.stockUom.toUpperCase()}
                              {item.defaultPurchase === p.uom && <span className="tag ml-1">Bawaan</span>}
                            </span>
                          ))}
                        </td>
                        <td>
                          <span className={`tag ${status === 'Bermasalah' ? 'tag-warn' : status === 'Baru' ? 'tag-ok' : ''}`}>{status}</span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {result && !result.ok && (
            <p role="alert" className="small text-error">
              {result.message}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-3">
            <p className="small mr-auto text-ink-muted">
              {plan.created} baru, {plan.updated} ditimpa, {plan.skipped} dilewati, {plan.problems.length} bermasalah.
            </p>
            <Link href={base} className="btn" aria-disabled={pending}>
              Batal
            </Link>
            <button type="button" className="btn btn-primary" onClick={save} disabled={pending || plan.payload.items.length === 0}>
              {pending ? 'Menyimpan…' : `Simpan ${plan.payload.items.length} Item`}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

function MapGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <h3 className="caps">{title}</h3>
      <ul className="divide-y divide-line rounded-md border border-line">{children}</ul>
    </div>
  )
}

function MapRow({ from, children }: { from: string; children: ReactNode }) {
  return (
    <li className="grid items-center gap-2 px-3 py-2 sm:grid-cols-[1fr_1.2fr]">
      <span className="font-semibold">{from}</span>
      {children}
    </li>
  )
}
