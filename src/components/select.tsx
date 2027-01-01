'use client'

import { Check, ChevronDown, Plus } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { searchOptions, type Searchable } from '@/lib/search-options'

export interface SelectOption extends Searchable {
  value: string
  /** Keterangan kecil di bawah label, misalnya "boleh" atau "tidak boleh". */
  hint?: string
  /** Teks tombol di HP bila label terlalu panjang, misalnya kode outlet. */
  short?: string
}

interface Props {
  label: string
  /** Nama isian form; nilai dikirim lewat input tersembunyi. */
  name: string
  options: SelectOption[]
  defaultValue?: string
  /** Keterangan di bawah kolom. */
  help?: string
  /** Dipanggil saat pilihan berganti (di luar form, misalnya pilihan outlet di header). */
  onChange?: (value: string) => void
  /** Label hanya untuk pembaca layar. */
  hideLabel?: boolean
  /** Kelas tambahan untuk tombol, misalnya ukuran ringkas di header. */
  buttonClassName?: string
  /** Lebar daftar pilihan bila lebih lebar dari tombol. */
  listClassName?: string
  /** Daftar yang lebih lebar dari tombol: "end" melebar ke kiri, untuk tombol di tepi kanan layar. */
  align?: 'start' | 'end'
  /** Baris aksi di bawah pilihan, misalnya "Tambah Kategori"; bukan nilai, hanya menjalankan onSelect. */
  action?: { label: string; onSelect: () => void }
  /** Teks tombol bila belum ada pilihan. */
  placeholder?: string
  /** Kolom cari di atas daftar, untuk daftar yang panjang. */
  searchable?: boolean
}

/**
 * Pengganti <select> bawaan agar tampil sama di semua browser.
 * Pola listbox WAI-ARIA: Enter/Spasi/↓ membuka, ↑↓ Home End memilih, huruf melompat, Esc menutup.
 */
export function Select({ label, name, options, defaultValue, help, onChange, hideLabel, buttonClassName, listClassName, align = 'start', action, placeholder, searchable }: Props) {
  const id = useId()
  const listId = `${id}-list`
  const labelId = `${id}-label`
  const [value, setValue] = useState(defaultValue ?? options[0]?.value ?? '')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [query, setQuery] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const typed = useRef({ text: '', at: 0 })

  const shown = searchable ? searchOptions(options, query) : options
  const selectedIndex = Math.max(0, options.findIndex(o => o.value === value))
  const selected = options.find(o => o.value === value)
  // Baris aksi ikut dinavigasi dengan panah, sesudah pilihan terakhir.
  const count = shown.length + (action ? 1 : 0)

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])

  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  function show() {
    setQuery('')
    setActive(selectedIndex)
    setOpen(true)
    requestAnimationFrame(() => (search.current ?? list.current)?.focus())
  }

  function choose(index: number) {
    if (action && index === shown.length) {
      setOpen(false)
      action.onSelect()
      return
    }
    const option = shown[index]
    if (option) {
      setValue(option.value)
      if (option.value !== value) onChange?.(option.value)
    }
    setOpen(false)
    button.current?.focus()
  }

  function jumpTo(key: string) {
    const now = Date.now()
    typed.current = {
      text: (now - typed.current.at < 600 ? typed.current.text : '') + key.toLowerCase(),
      at: now,
    }
    const found = options.findIndex(o => o.label.toLowerCase().startsWith(typed.current.text))
    if (found >= 0) setActive(found)
  }

  function onButtonKey(event: KeyboardEvent) {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
      event.preventDefault()
      show()
    }
  }

  function onListKey(event: KeyboardEvent) {
    const last = count - 1
    const moves: Record<string, () => void> = {
      ArrowDown: () => setActive(i => Math.min(last, i + 1)),
      ArrowUp: () => setActive(i => Math.max(0, i - 1)),
      Home: () => setActive(0),
      End: () => setActive(last),
      Enter: () => choose(active),
      ' ': () => choose(active),
      Escape: () => {
        setOpen(false)
        button.current?.focus()
      },
    }
    // Di kolom cari, spasi dan Home/End dipakai untuk mengetik.
    if (searchable && [' ', 'Home', 'End'].includes(event.key)) return
    if (moves[event.key]) {
      event.preventDefault()
      // Esc di dalam panel samping hanya menutup daftar ini, bukan panelnya.
      event.stopPropagation()
      moves[event.key]!()
    } else if (event.key === 'Tab') {
      setOpen(false)
    } else if (!searchable && event.key.length === 1) {
      jumpTo(event.key)
    }
  }

  return (
    <div ref={root} className="relative">
      <span id={labelId} className={hideLabel ? 'sr-only' : 'block'}>
        {label}
      </span>
      <input type="hidden" name={name} value={value} />
      <button
        ref={button}
        type="button"
        className={`field flex items-center gap-2 text-left hover:border-ink-muted ${buttonClassName ?? ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-labelledby={`${labelId} ${id}-value`}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onButtonKey}
      >
        <span id={`${id}-value`} className="flex-1 truncate">
          {selected ? (
            selected.short ? (
              <>
                <span className="sm:hidden">{selected.short}</span>
                <span className="hidden sm:inline">{selected.label}</span>
              </>
            ) : (
              selected.label
            )
          ) : (
            <span className="text-ink-muted">{placeholder ?? 'Pilih'}</span>
          )}
        </span>
        <ChevronDown className={`size-4 shrink-0 text-ink-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {help && <span className="hint">{help}</span>}

      {open && (
        <div
          className={`absolute z-50 mt-1 max-w-[calc(100vw-24px)] rounded-lg border border-line bg-surface-200 p-1 shadow-[0_8px_24px_rgb(16_26_20/0.12)] ${
            align === 'end' ? 'right-0' : 'left-0'
          } ${listClassName ?? (align === 'end' ? 'left-0' : 'right-0')}`}
        >
          {searchable && (
            <input
              ref={search}
              className="field mb-1"
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={`${id}-opt-${active}`}
              aria-label={`Cari ${label}`}
              autoComplete="off"
              placeholder="Ketik untuk mencari"
              value={query}
              onChange={event => {
                setQuery(event.target.value)
                setActive(0)
              }}
              onKeyDown={onListKey}
            />
          )}
          <ul
            ref={list}
            id={listId}
            role="listbox"
            tabIndex={-1}
            aria-labelledby={labelId}
            aria-activedescendant={`${id}-opt-${active}`}
            onKeyDown={searchable ? undefined : onListKey}
            className="max-h-64 overflow-y-auto outline-none"
          >
            {shown.map((option, index) => {
              const isSelected = option.value === value
              return (
                <li
                  key={option.value}
                  id={`${id}-opt-${index}`}
                  data-index={index}
                  role="option"
                  aria-selected={isSelected}
                  onPointerMove={() => setActive(index)}
                  onClick={() => choose(index)}
                  className={`flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-3 py-1.5 ${
                    index === active ? 'bg-surface-100' : ''
                  } ${isSelected ? 'font-semibold text-brand-strong' : ''}`}
                >
                  <span className="flex-1">
                    {option.label}
                    {option.hint && <span className="block text-xs font-normal text-ink-muted">{option.hint}</span>}
                  </span>
                  {isSelected && <Check className="size-4 shrink-0" />}
                </li>
              )
            })}
            {action && (
              <li
                id={`${id}-opt-${shown.length}`}
                data-index={shown.length}
                role="option"
                aria-selected={false}
                onPointerMove={() => setActive(shown.length)}
                onClick={() => choose(shown.length)}
                className={`flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-3 py-1.5 font-semibold text-brand-strong ${
                  shown.length ? 'mt-1 border-t border-line pt-2' : ''
                } ${active === shown.length ? 'bg-surface-100' : ''}`}
              >
                <Plus className="size-4 shrink-0" aria-hidden="true" />
                <span className="flex-1">{action.label}</span>
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  )
}
