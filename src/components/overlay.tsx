'use client'

import { X } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useId, useRef, type MouseEvent, type ReactNode } from 'react'

interface Props {
  title: string
  /** Alamat halaman tanpa panel; dibuka lagi saat panel ditutup. */
  closeHref: string
  children: ReactNode
}

/**
 * Buka <dialog> sebagai modal tanpa memfokuskan tombol Tutup (showModal() memilih elemen pertama,
 * yaitu tombol Tutup). Di desktop fokus ke kolom isian pertama; di layar sentuh ke dialognya saja,
 * supaya keyboard tidak langsung muncul menutupi isi.
 */
export function openModal(dialog: HTMLDialogElement) {
  if (dialog.open) return
  dialog.showModal()
  const field = dialog.querySelector<HTMLElement>('input:not([type="hidden"]):not([disabled]), textarea:not([disabled])')
  if (field && !window.matchMedia('(pointer: coarse)').matches) field.focus()
  else dialog.focus()
}

/**
 * Panel dan dialog dibuka lewat alamat (?panel=…), jadi bisa ditautkan dan tombol Kembali browser menutupnya.
 * <dialog> bawaan mengurus Esc, kunci fokus, dan mengembalikan fokus.
 */
function useModal(closeHref: string) {
  const ref = useRef<HTMLDialogElement>(null)
  const router = useRouter()
  useEffect(() => {
    if (ref.current) openModal(ref.current)
  }, [])
  return {
    ref,
    tabIndex: -1,
    onClose: () => router.replace(closeHref, { scroll: false }),
    // Klik di luar kotak (pada latar) menutup.
    onClick: (event: MouseEvent<HTMLDialogElement>) => {
      if (event.target === event.currentTarget) event.currentTarget.close()
    },
  }
}

export function Drawer({ title, closeHref, children }: Props) {
  const modal = useModal(closeHref)
  const titleId = useId()
  return (
    <dialog {...modal} className="drawer" aria-labelledby={titleId}>
      <div className="flex h-full flex-col">
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line pr-2 pl-6">
          <h2 id={titleId} className="heading flex-1 truncate">
            {title}
          </h2>
          <Link href={closeHref} replace scroll={false} className="btn btn-ghost btn-icon tip tip-left" aria-label="Tutup Panel" data-tip="Tutup (Esc)">
            <X className="size-5" />
          </Link>
        </div>
        <div className="flex-1 overflow-y-auto p-6">{children}</div>
      </div>
    </dialog>
  )
}

export function Confirm({ title, closeHref, children }: Props) {
  const modal = useModal(closeHref)
  const titleId = useId()
  return (
    <dialog {...modal} className="confirm" role="alertdialog" aria-labelledby={titleId}>
      <div className="space-y-4 p-6">
        <h2 id={titleId} className="heading">
          {title}
        </h2>
        {children}
      </div>
    </dialog>
  )
}

/** Tombol Batal di dalam panel atau dialog. */
export function CancelLink({ href }: { href: string }) {
  return (
    <Link href={href} replace scroll={false} className="btn">
      Batal
    </Link>
  )
}
