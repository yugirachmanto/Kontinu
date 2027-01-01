'use client'

import { X } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { playExit } from '@/lib/exit-motion'

/**
 * Panel dari bawah layar untuk tablet kasir. Ketuk area gelap di luar panel untuk menutup.
 * Tutup lewat X atau area gelap memakai animasi keluar 120 ms; selama itu ketukan langsung ke layar
 * di belakang (pointer-events mati), jadi kasir tidak tertahan. Tutup dari tombol aksi tetap langsung.
 */
export function Sheet({
  title,
  onClose,
  children,
  footer,
  locked = false,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  footer: ReactNode
  /** Sedang mengirim: panel tidak bisa ditutup dan isinya tidak bisa diubah. */
  locked?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const closing = useRef(false)
  // onClose sudah dipanggil; render ulang sesudah ini (bukan selama animasi) berarti panel dipakai lagi.
  const closed = useRef(false)
  /** Tampilkan lagi bila panel ini tetap terpasang sesudah ditutup (dipakai ulang, atau penutupan diabaikan). */
  const restore = () => {
    if (!closed.current) return
    closing.current = false
    closed.current = false
    ref.current?.classList.remove('closing')
  }
  useEffect(restore)
  const close = () => {
    if (!ref.current || closing.current || locked) return
    closing.current = true
    playExit(
      ref.current,
      () => {
        closed.current = true
        onClose()
        setTimeout(restore, 400)
      },
      { reduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches, timeoutMs: 200 },
    )
  }
  return (
    <div
      ref={ref}
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={event => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <div className="sheet">
        <span className="sheet-grip" aria-hidden="true" />
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 pt-2 pb-3">
          <h2 className="heading">{title}</h2>
          <button type="button" className="btn btn-ghost btn-icon" onClick={close} disabled={locked} aria-label="Tutup">
            <X className="size-5" />
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-4" inert={locked}>{children}</div>
        <div className="border-t border-line p-4">{footer}</div>
      </div>
    </div>
  )
}
