'use client'

import { ArrowDown, ArrowUp, Check, Pencil, Trash2, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, useTransition, type KeyboardEvent } from 'react'
import { openModal } from '@/components/overlay'
import { Select } from '@/components/select'
import { revenueGroups, type RevenueGroup } from '@/lib/menu'
import {
  createCategory,
  deleteCategory,
  moveCategory,
  renameCategory,
  setCategoryActive,
  setCategoryGroup,
  setCategoryStation,
  type CategoryResult,
} from './actions'

export interface PickerCategory {
  id: string
  name: string
  active: boolean
  /** Kelompok pendapatan untuk laporan dan jurnal penjualan. */
  group: RevenueGroup
  /** Jumlah menu di kategori ini; hanya kategori kosong yang bisa dihapus. */
  items: number
  /** Stall kategori per outlet (id outlet ke id stall); tidak ada berarti ikut stall pertama. */
  stations?: Record<string, string>
}

/** Outlet dengan lebih dari satu stall aktif; urutan stall = urutan di tab Stall (pertama = bawaan). */
export interface StallOutlet {
  id: string
  name: string
  stations: { id: string; name: string }[]
}

/**
 * Pilihan Kategori di form menu, dengan "+ Tambah Kategori" di ujung daftar. Dialognya untuk
 * menambah kategori dan, di bawahnya, mengelola semua kategori (ganti nama, urutan, aktif, hapus).
 * Dialog ini berada di dalam form menu, jadi tidak memakai <form> sendiri dan isian menu tidak hilang.
 */
export function CategoryPicker({
  business,
  categories,
  defaultValue,
  stallOutlets = [],
}: {
  business: string
  categories: PickerCategory[]
  defaultValue?: string
  stallOutlets?: StallOutlet[]
}) {
  const [list, setList] = useState(categories)
  const [value, setValue] = useState(defaultValue ?? categories[0]?.id ?? '')
  const [open, setOpen] = useState(false)
  // Naik saat dialog mengganti pilihan, supaya pilihan barunya tampil.
  const [version, setVersion] = useState(0)
  // Data baru dari server setelah perubahan: daftar ikut diperbarui.
  useEffect(() => setList(categories), [categories])

  return (
    <>
      <Select
        key={version}
        label="Kategori"
        name="category"
        defaultValue={value}
        placeholder="Pilih kategori"
        onChange={setValue}
        options={list.map(c => ({ value: c.id, label: c.name, hint: c.active ? undefined : 'Nonaktif' }))}
        action={{ label: 'Tambah Kategori', onSelect: () => setOpen(true) }}
      />
      {open && (
        <CategoryDialog
          business={business}
          stallOutlets={stallOutlets}
          list={list}
          setList={setList}
          onAdded={id => {
            setValue(id)
            setVersion(v => v + 1)
            setOpen(false)
          }}
          onRemoved={id => {
            if (id !== value) return
            setValue('')
            setVersion(v => v + 1)
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

function CategoryDialog({
  business,
  stallOutlets,
  list,
  setList,
  onAdded,
  onRemoved,
  onClose,
}: {
  business: string
  stallOutlets: StallOutlet[]
  list: PickerCategory[]
  setList: (update: (list: PickerCategory[]) => PickerCategory[]) => void
  onAdded: (id: string) => void
  onRemoved: (id: string) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const nameId = useId()
  const [name, setName] = useState('')
  const [message, setMessage] = useState('')
  const [pending, start] = useTransition()
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)

  useEffect(() => {
    if (ref.current) openModal(ref.current)
  }, [])

  function run(task: () => Promise<CategoryResult>, after?: (result: CategoryResult & { ok: true }) => void) {
    setMessage('')
    start(async () => {
      const result = await task()
      if (!result.ok) setMessage(result.message)
      else after?.(result)
    })
  }

  function add() {
    const trimmed = name.trim()
    if (!trimmed) return setMessage('Isi nama kategori.')
    run(
      () => createCategory(business, trimmed),
      result => {
        if (result.id) {
          setList(l => [...l, { id: result.id!, name: trimmed, active: true, group: result.group ?? 'food', items: 0 }])
          onAdded(result.id)
        }
      },
    )
  }

  function saveName() {
    if (!renaming) return
    const trimmed = renaming.name.trim()
    run(
      () => renameCategory(business, renaming.id, trimmed),
      () => {
        setList(l => l.map(c => (c.id === renaming.id ? { ...c, name: trimmed } : c)))
        setRenaming(null)
      },
    )
  }

  function move(id: string, direction: -1 | 1) {
    run(
      () => moveCategory(business, id, direction),
      () =>
        setList(l => {
          const next = [...l]
          const from = next.findIndex(c => c.id === id)
          const to = from + direction
          if (from < 0 || to < 0 || to >= next.length) return l
          ;[next[from], next[to]] = [next[to]!, next[from]!]
          return next
        }),
    )
  }

  // Di dalam form menu: Enter tidak boleh mengirim form menu.
  const onEnter = (action: () => void) => (event: KeyboardEvent) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      action()
    }
  }

  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      className="confirm"
      aria-labelledby={titleId}
      // Hanya dialog ini yang tertutup, bukan panel menu di belakangnya.
      onClose={event => {
        event.stopPropagation()
        onClose()
      }}
      onClick={event => {
        if (event.target === event.currentTarget) event.currentTarget.close()
      }}
      // Esc menutup dialog ini saja, bukan panel menu di belakangnya.
      onCancel={event => event.stopPropagation()}
    >
      <div className="space-y-5 p-6">
        <div className="flex items-start gap-2">
          <h2 id={titleId} className="heading flex-1">
            Tambah Kategori
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-icon -mt-1 -mr-2 tip tip-left"
            aria-label="Tutup"
            data-tip="Tutup (Esc)"
            onClick={() => ref.current?.close()}
          >
            <X className="size-5" />
          </button>
        </div>

        <div>
          <label htmlFor={nameId} className="block">
            Nama Kategori
          </label>
          <div className="mt-1 flex gap-2">
            <input
              id={nameId}
              className="field mt-0 flex-1"
              value={name}
              maxLength={40}
              autoFocus
              placeholder="Misalnya Minuman"
              onChange={e => setName(e.target.value)}
              onKeyDown={onEnter(add)}
            />
            <button type="button" className="btn btn-primary" disabled={pending} onClick={add}>
              Tambah
            </button>
          </div>
          <span className="hint">Kategori baru langsung terpilih untuk menu ini.</span>
        </div>

        {message && (
          <p role="alert" className="small text-error">
            {message}
          </p>
        )}

        {list.length > 0 && (
          <section className="space-y-2 border-t border-line pt-4" aria-labelledby={`${titleId}-kelola`}>
            <h3 id={`${titleId}-kelola`} className="font-semibold">
              Kelola Kategori
            </h3>
            <p className="small text-ink-muted">
              Urutan ini juga urutan kategori di kasir. Kategori nonaktif dan menunya tidak muncul di kasir. Kelompok (Makanan, Minuman, Lainnya)
              memisahkan pendapatan di laporan dan jurnal.
              {stallOutlets.length > 0 && ' Stall menentukan tempat CO menu kategori itu dicetak di tiap outlet.'}
            </p>
            <ul className="divide-y divide-line rounded-md border border-line">
              {list.map((category, index) => (
                <li key={category.id} className="flex min-h-12 flex-wrap items-center gap-x-1 py-1 pr-1 pl-3">
                  {renaming?.id === category.id ? (
                    <>
                      <input
                        className="field mt-0 h-9 flex-1"
                        value={renaming.name}
                        maxLength={40}
                        autoFocus
                        aria-label={`Nama baru untuk ${category.name}`}
                        onChange={e => setRenaming({ id: category.id, name: e.target.value })}
                        onKeyDown={onEnter(saveName)}
                      />
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon tip tip-left"
                        aria-label="Simpan Nama"
                        data-tip="Simpan Nama"
                        disabled={pending}
                        onClick={saveName}
                      >
                        <Check className="size-4" />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon tip tip-left"
                        aria-label="Batal Ganti Nama"
                        data-tip="Batal"
                        onClick={() => setRenaming(null)}
                      >
                        <X className="size-4" />
                      </button>
                    </>
                  ) : deleting === category.id ? (
                    <>
                      <span className="small flex-1">Hapus {category.name}?</span>
                      <button
                        type="button"
                        className="btn btn-danger"
                        disabled={pending}
                        onClick={() =>
                          run(
                            () => deleteCategory(business, category.id),
                            () => {
                              setList(l => l.filter(c => c.id !== category.id))
                              setDeleting(null)
                              onRemoved(category.id)
                            },
                          )
                        }
                      >
                        Hapus
                      </button>
                      <button type="button" className="btn" onClick={() => setDeleting(null)}>
                        Batal
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="flex min-w-0 flex-1 basis-full items-baseline gap-2 py-1 sm:basis-0">
                        <span className={`min-w-0 truncate ${category.active ? 'font-semibold' : 'text-ink-muted'}`}>{category.name}</span>
                        <span className="small shrink-0 text-ink-muted">
                          {category.items} menu{category.active ? '' : ' · Nonaktif'}
                        </span>
                      </span>
                      <span className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1">
                        <select
                          className="field mt-0 h-9 w-auto py-0 text-sm"
                          aria-label={`Kelompok pendapatan ${category.name}`}
                          value={category.group}
                          disabled={pending}
                          onChange={event => {
                            const group = event.target.value as RevenueGroup
                            run(
                              () => setCategoryGroup(business, category.id, group),
                              () => setList(l => l.map(c => (c.id === category.id ? { ...c, group } : c))),
                            )
                          }}
                        >
                          {revenueGroups.map(g => (
                            <option key={g.value} value={g.value}>
                              {g.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className={`btn btn-ghost h-9 shrink-0 px-2 text-sm ${category.active ? '' : 'text-brand-strong'}`}
                          disabled={pending}
                          onClick={() =>
                            run(
                              () => setCategoryActive(business, category.id, !category.active),
                              () => setList(l => l.map(c => (c.id === category.id ? { ...c, active: !c.active } : c))),
                            )
                          }
                        >
                          {category.active ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon tip tip-left"
                          aria-label={`Naikkan ${category.name}`}
                          data-tip="Naikkan"
                          disabled={pending || index === 0}
                          onClick={() => move(category.id, -1)}
                        >
                          <ArrowUp className="size-4" />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon tip tip-left"
                          aria-label={`Turunkan ${category.name}`}
                          data-tip="Turunkan"
                          disabled={pending || index === list.length - 1}
                          onClick={() => move(category.id, 1)}
                        >
                          <ArrowDown className="size-4" />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon tip tip-left"
                          aria-label={`Ganti Nama ${category.name}`}
                          data-tip="Ganti Nama"
                          onClick={() => setRenaming({ id: category.id, name: category.name })}
                        >
                          <Pencil className="size-4" />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon tip tip-left text-error disabled:opacity-40"
                          aria-label={category.items ? `${category.name} masih punya menu` : `Hapus ${category.name}`}
                          data-tip={category.items ? 'Masih Ada Menu' : 'Hapus Kategori'}
                          disabled={category.items > 0}
                          onClick={() => setDeleting(category.id)}
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </span>
                      {stallOutlets.length > 0 && (
                        <span className="flex basis-full flex-wrap gap-x-3 gap-y-1 pb-1">
                          {stallOutlets.map(outlet => (
                            <label key={outlet.id} className="small flex max-w-full min-w-0 items-center gap-2 text-ink-muted">
                              {stallOutlets.length > 1 ? `Stall ${outlet.name}` : 'Stall'}
                              <select
                                className="field mt-0 h-9 w-auto max-w-full min-w-0 py-0 text-sm text-ink"
                                aria-label={`Stall ${category.name} di ${outlet.name}`}
                                value={category.stations?.[outlet.id] ?? ''}
                                disabled={pending}
                                onChange={event => {
                                  const station = event.target.value
                                  run(
                                    () => setCategoryStation(business, outlet.id, category.id, station),
                                    () =>
                                      setList(l =>
                                        l.map(c => {
                                          if (c.id !== category.id) return c
                                          const stations = { ...c.stations }
                                          if (station) stations[outlet.id] = station
                                          else delete stations[outlet.id]
                                          return { ...c, stations }
                                        }),
                                      ),
                                  )
                                }}
                              >
                                <option value="">Ikut Stall Pertama ({outlet.stations[0]?.name})</option>
                                {outlet.stations.map(s => (
                                  <option key={s.id} value={s.id}>
                                    {s.name}
                                  </option>
                                ))}
                              </select>
                            </label>
                          ))}
                        </span>
                      )}
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </dialog>
  )
}
