'use client'

import { useState, useTransition } from 'react'
import { Select } from '@/components/select'
import { quickAddUom } from '../satuan/actions'

export interface Option {
  id: string
  name: string
}

/**
 * Pilihan satuan dengan "+ Tambah Satuan" di baris paling bawah. Satuan baru langsung disimpan
 * dan terpilih, tanpa meninggalkan form.
 */
export function UomSelect({
  business,
  label,
  name,
  uoms,
  defaultValue,
  help,
  canAdd,
  placeholder,
}: {
  business: string
  label: string
  name: string
  uoms: Option[]
  defaultValue?: string
  help?: string
  canAdd: boolean
  placeholder?: string
}) {
  const [list, setList] = useState(uoms)
  const [value, setValue] = useState(defaultValue)
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState('')
  const [message, setMessage] = useState('')
  const [pending, start] = useTransition()

  function save() {
    start(async () => {
      const result = await quickAddUom(business, draft)
      if (!result.ok) {
        setMessage(result.message)
        return
      }
      setList(current => [...current, { id: result.id, name: result.name }])
      setValue(result.id)
      setAdding(false)
      setDraft('')
      setMessage('')
    })
  }

  return (
    <div className="space-y-2">
      <Select
        // Pasang ulang setelah satuan baru ditambah, agar satuan itu terpilih.
        key={`${value ?? ''}-${list.length}`}
        label={label}
        name={name}
        options={list.map(u => ({ value: u.id, label: u.name }))}
        defaultValue={value ?? ''}
        onChange={setValue}
        help={adding ? undefined : help}
        placeholder={placeholder}
        action={canAdd ? { label: 'Tambah Satuan', onSelect: () => setAdding(true) } : undefined}
      />
      {adding && (
        <div className="space-y-2 rounded-md border border-line bg-surface-100 p-3">
          <label className="block">
            Nama Satuan Baru
            <input
              className="field"
              value={draft}
              maxLength={20}
              autoFocus
              placeholder="Misalnya SAK"
              onChange={event => setDraft(event.target.value.toUpperCase())}
              onKeyDown={event => {
                // Enter menyimpan satuan, bukan mengirim form item.
                if (event.key === 'Enter') {
                  event.preventDefault()
                  save()
                }
              }}
            />
          </label>
          {message && <p className="small text-error">{message}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn" onClick={() => setAdding(false)}>
              Batal
            </button>
            <button type="button" className="btn btn-primary" onClick={save} disabled={pending || !draft.trim()}>
              {pending ? 'Menyimpan…' : 'Simpan Satuan'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/** Kategori dan subkategori: pilihan subkategori mengikuti kategori yang dipilih. */
export function CategoryFields({
  categories,
  defaultCategory,
  defaultSubcategory,
}: {
  categories: (Option & { parent_id: string | null })[]
  defaultCategory?: string
  defaultSubcategory?: string | null
}) {
  const tops = categories.filter(c => !c.parent_id)
  const [category, setCategory] = useState(defaultCategory ?? '')
  const subs = categories.filter(c => c.parent_id === category)
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Select
        label="Kategori"
        name="category"
        options={tops.map(c => ({ value: c.id, label: c.name }))}
        defaultValue={defaultCategory ?? ''}
        placeholder="Pilih Kategori"
        onChange={setCategory}
        help="Menentukan akun persediaan item."
      />
      <Select
        key={category}
        label="Subkategori"
        name="subcategory"
        options={[
          { value: '', label: subs.length ? 'Tanpa Subkategori' : 'Belum Ada Subkategori' },
          ...subs.map(c => ({ value: c.id, label: c.name })),
        ]}
        defaultValue={category === defaultCategory ? (defaultSubcategory ?? '') : ''}
      />
    </div>
  )
}
