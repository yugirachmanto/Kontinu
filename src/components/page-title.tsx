'use client'

import { Info } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'

/**
 * Judul halaman dengan kalimat penjelas. Di desktop penjelasnya selalu tampil; di HP disembunyikan
 * di balik tombol ⓘ supaya bagian atas halaman tidak memakan layar.
 */
export function PageTitle({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const noteId = useId()
  return (
    <div>
      <div className="flex items-center gap-1">
        <h1 className="title">{title}</h1>
        <button
          type="button"
          className={`btn btn-ghost btn-icon -my-2 size-9 md:hidden ${open ? 'text-brand' : 'text-ink-muted'}`}
          aria-label={open ? 'Sembunyikan Penjelasan' : 'Tampilkan Penjelasan'}
          aria-expanded={open}
          aria-controls={noteId}
          onClick={() => setOpen(value => !value)}
        >
          <Info className="size-[18px]" />
        </button>
      </div>
      <p id={noteId} className={`small mt-1 text-ink-muted md:block ${open ? 'block' : 'hidden'}`}>
        {children}
      </p>
    </div>
  )
}
