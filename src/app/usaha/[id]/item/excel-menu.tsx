'use client'

import { Download, FileSpreadsheet, Upload } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'
import { readXlsx, type ReadCell } from '@/lib/xlsx-read'

const maxBytes = 5 * 1024 * 1024

/** Kunci sessionStorage untuk berkas yang dibaca di Daftar Item dan dipetakan di halaman impor. */
export const importKey = (business: string) => `kontinu:impor-item:${business}`

export type PendingImport = { name: string; rows?: ReadCell[][]; error?: string }

/**
 * Tombol ikon Excel di samping pencarian Item Master: Unduh Templat dan Unggah Excel. Berkas dibaca
 * di browser, lalu layar pemetaan dibuka; belum ada yang tersimpan sampai disetujui di sana.
 */
export function ExcelMenu({ business, canEdit }: { business: string; canEdit: boolean }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const router = useRouter()
  const base = `/usaha/${business}/item`

  async function read(file: File | undefined) {
    if (!file) return
    setBusy(true)
    let pending: PendingImport
    if (file.size > maxBytes) {
      pending = { name: file.name, error: 'Berkas lebih dari 5 MB. Pecah menjadi beberapa berkas.' }
    } else {
      try {
        const rows = await readXlsx(new Uint8Array(await file.arrayBuffer()))
        pending = { name: file.name, rows }
      } catch (e) {
        pending = { name: file.name, error: e instanceof Error ? e.message : 'Berkas tidak bisa dibaca.' }
      }
    }
    try {
      sessionStorage.setItem(importKey(business), JSON.stringify(pending))
    } catch {
      sessionStorage.setItem(importKey(business), JSON.stringify({ name: file.name, error: 'Berkas terlalu besar untuk dibaca di browser ini.' }))
    }
    router.push(`${base}/impor`)
  }

  const itemClass = 'flex h-11 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-surface-100 active:bg-surface-100'
  return (
    <div className="relative">
      <button
        type="button"
        className="btn btn-icon tip tip-left"
        aria-label="Excel"
        data-tip="Excel"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy}
        onClick={() => setOpen(value => !value)}
      >
        <FileSpreadsheet className="size-4" />
      </button>
      {canEdit && (
        <input
          ref={input}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="hidden"
          aria-label="Berkas Excel"
          onChange={event => void read(event.currentTarget.files?.[0])}
        />
      )}
      {open && (
        <>
          <div className="fixed inset-0 z-40" aria-hidden="true" onClick={() => setOpen(false)} />
          <div
            role="menu"
            className="absolute right-0 z-50 mt-2 w-56 rounded-xl border border-line bg-surface-200 p-1.5 shadow-[0_8px_24px_rgb(16_26_20/0.14)]"
          >
            <a href={`${base}/templat`} role="menuitem" className={itemClass} onClick={() => setOpen(false)}>
              <Download className="size-4 text-ink-muted" />
              Unduh Templat
            </a>
            {canEdit && (
              <button
                type="button"
                role="menuitem"
                className={itemClass}
                onClick={() => {
                  setOpen(false)
                  input.current?.click()
                }}
              >
                <Upload className="size-4 text-ink-muted" />
                Unggah Excel
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
