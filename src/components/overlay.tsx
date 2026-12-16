'use client'

import { X } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { playExit } from '@/lib/exit-motion'
import { createContext, useCallback, useContext, useEffect, useId, useRef, type MouseEvent, type ReactNode, type SyntheticEvent } from 'react'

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

/** Tutup panel atau dialog yang sedang terbuka dengan animasi keluar (dipakai tombol Tutup dan Batal). */
const CloseContext = createContext<(() => void) | null>(null)

/**
 * Panel dan dialog dibuka lewat alamat (?panel=…), jadi bisa ditautkan dan tombol Kembali browser menutupnya.
 * <dialog> bawaan mengurus Esc, kunci fokus, dan mengembalikan fokus. Tutup lewat Esc, latar, tombol Tutup,
 * atau Batal memakai animasi keluar dulu, baru pindah alamat. Tutup karena simpan (redirect server) langsung hilang.
 */
function useModal(closeHref: string) {
  const ref = useRef<HTMLDialogElement>(null)
  const closing = useRef(false)
  const left = useRef(false)
  const router = useRouter()
  /** Pindah ke alamat tanpa panel, sekali saja. */
  const leave = useCallback(() => {
    if (left.current) return
    left.current = true
    router.replace(closeHref, { scroll: false })
  }, [closeHref, router])
  useEffect(() => {
    if (ref.current) openModal(ref.current)
  }, [])
  const close = useCallback(() => {
    const dialog = ref.current
    if (!dialog || closing.current) return
    closing.current = true
    playExit(
      dialog,
      () => {
        leave()
        dialog.close()
      },
      { reduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches },
    )
  }, [leave])
  return {
    close,
    props: {
      ref,
      tabIndex: -1,
      // Esc: tahan penutupan bawaan supaya animasi keluar sempat jalan.
      onCancel: (event: SyntheticEvent<HTMLDialogElement>) => {
        event.preventDefault()
        close()
      },
      // Penutupan apa pun (termasuk Esc yang tidak bisa ditahan browser) tetap pindah alamat.
      onClose: leave,
      // Klik di luar kotak (pada latar) menutup.
      onClick: (event: MouseEvent<HTMLDialogElement>) => {
        if (event.target === event.currentTarget) close()
      },
    },
  }
}

/** Tautan penutup: animasi keluar bila ada panel terbuka, tetap tautan biasa (bisa dibuka di tab baru). */
function CloseLink({
  href,
  className,
  children,
  ...rest
}: {
  href: string
  className: string
  children: ReactNode
  'aria-label'?: string
  'data-tip'?: string
}) {
  const close = useContext(CloseContext)
  return (
    <Link
      {...rest}
      href={href}
      replace
      scroll={false}
      className={className}
      onClick={event => {
        if (!close || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
        event.preventDefault()
        close()
      }}
    >
      {children}
    </Link>
  )
}

export function Drawer({ title, closeHref, children }: Props) {
  const { close, props } = useModal(closeHref)
  const titleId = useId()
  return (
    <CloseContext.Provider value={close}>
      <dialog {...props} className="drawer" aria-labelledby={titleId}>
        <div className="flex h-full flex-col">
          <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line pr-2 pl-6">
            <h2 id={titleId} className="heading flex-1 truncate">
              {title}
            </h2>
            <CloseLink href={closeHref} className="btn btn-ghost btn-icon tip tip-left" aria-label="Tutup Panel" data-tip="Tutup (Esc)">
              <X className="size-5" />
            </CloseLink>
          </div>
          <div className="flex-1 overflow-y-auto p-6">{children}</div>
        </div>
      </dialog>
    </CloseContext.Provider>
  )
}

export function Confirm({ title, closeHref, children }: Props) {
  const { close, props } = useModal(closeHref)
  const titleId = useId()
  return (
    <CloseContext.Provider value={close}>
      <dialog {...props} className="confirm" role="alertdialog" aria-labelledby={titleId}>
        <div className="space-y-4 p-6">
          <h2 id={titleId} className="heading">
            {title}
          </h2>
          {children}
        </div>
      </dialog>
    </CloseContext.Provider>
  )
}

/** Tombol Batal di dalam panel atau dialog. */
export function CancelLink({ href }: { href: string }) {
  return (
    <CloseLink href={href} className="btn">
      Batal
    </CloseLink>
  )
}
