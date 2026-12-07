'use client'

import { X } from 'lucide-react'
import type { ReactNode } from 'react'

/** Panel dari bawah layar untuk tablet kasir. */
export function Sheet({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer: ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end bg-black/40" role="dialog" aria-modal="true" aria-label={title}>
      <div className="mx-auto flex max-h-[92dvh] w-full max-w-md flex-col rounded-t-lg bg-surface-100">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="heading">{title}</h2>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Tutup">
            <X className="size-5" />
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-4">{children}</div>
        <div className="border-t border-line p-4">{footer}</div>
      </div>
    </div>
  )
}
