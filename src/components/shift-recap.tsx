'use client'

import { Check, Copy, MessageCircle, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { openModal } from './overlay'

/** Pratinjau rekap shift dengan tombol Salin Rekap dan Kirim ke WhatsApp. */
export function RecapActions({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const [failed, setFailed] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setFailed(false)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setFailed(true)
    }
  }

  return (
    <div className="space-y-3">
      <pre className="max-h-72 overflow-y-auto rounded-md border border-line bg-surface-200 p-3 font-sans text-sm whitespace-pre-wrap">{text}</pre>
      {failed && <p className="small text-error">Tidak bisa menyalin otomatis. Tekan lama teks di atas untuk menyalin.</p>}
      <div className="flex gap-2">
        <button type="button" className="btn flex-1" onClick={() => void copy()}>
          {copied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
          {copied ? 'Tersalin' : 'Salin Rekap'}
        </button>
        <a className="btn flex-1" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
          <MessageCircle className="size-4" aria-hidden="true" />
          Kirim ke WhatsApp
        </a>
      </div>
    </div>
  )
}

/** Tombol Rekap di halaman Shift: ambil rekap dari server, lalu tampilkan dalam dialog. */
export function ShiftRecapButton({ load, icon = false }: { load: () => Promise<{ text: string } | { error: string }>; icon?: boolean }) {
  const [state, setState] = useState<{ text: string } | { error: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    if (state && ref.current) openModal(ref.current)
  }, [state])

  async function open() {
    setBusy(true)
    try {
      setState(await load())
    } catch {
      setState({ error: 'Rekap tidak bisa dimuat. Coba lagi.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {icon ? (
        <button
          type="button"
          className="btn btn-ghost btn-icon tip tip-left"
          data-tip="Rekap Shift"
          aria-label="Rekap Shift"
          onClick={() => void open()}
          disabled={busy}
        >
          <MessageCircle className="size-4" aria-hidden="true" />
        </button>
      ) : (
        <button type="button" className="btn" onClick={() => void open()} disabled={busy}>
          <MessageCircle className="size-4" aria-hidden="true" />
          {busy ? 'Memuat…' : 'Rekap Shift'}
        </button>
      )}
      {state && (
        <dialog
          ref={ref}
          tabIndex={-1}
          className="confirm"
          aria-label="Rekap Shift"
          onClose={() => setState(null)}
          onClick={event => {
            if (event.target === event.currentTarget) event.currentTarget.close()
          }}
        >
          <div className="space-y-4 p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="heading">Rekap Shift</h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon tip tip-left"
                data-tip="Tutup (Esc)"
                aria-label="Tutup"
                onClick={() => ref.current?.close()}
              >
                <X className="size-5" />
              </button>
            </div>
            {'text' in state ? <RecapActions text={state.text} /> : <p className="text-error">{state.error}</p>}
          </div>
        </dialog>
      )}
    </>
  )
}
