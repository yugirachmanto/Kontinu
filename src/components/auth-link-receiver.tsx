'use client'

import { useEffect, useState, useTransition } from 'react'
import { inspectLink, acceptLink } from '@/app/auth/link-actions'
import { parseAuthLink } from '@/lib/auth-link'

type View =
  | { state: 'none' | 'checking' | 'failed' }
  | { state: 'confirm'; type: 'invite' | 'recovery'; email: string; accessToken: string; refreshToken: string }

/**
 * Dipasang di semua halaman: tautan undangan dan lupa sandi bisa mendarat di mana saja.
 * Sesi baru dibuat hanya setelah orangnya melihat email tujuan dan menekan Lanjutkan,
 * supaya tautan kiriman orang lain tidak diam-diam memasukkannya ke akun orang itu.
 */
export function AuthLinkReceiver() {
  const [view, setView] = useState<View>({ state: 'none' })
  const [pending, start] = useTransition()

  useEffect(() => {
    function read() {
      const link = parseAuthLink(window.location.hash)
      if (!link) return
      // Token tidak boleh tertinggal di alamat atau riwayat browser.
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
      if (link.kind === 'failed') return setView({ state: 'failed' })
      setView({ state: 'checking' })
      inspectLink(link.accessToken)
        .then(email =>
          setView(
            email
              ? { state: 'confirm', type: link.type, email, accessToken: link.accessToken, refreshToken: link.refreshToken }
              : { state: 'failed' },
          ),
        )
        .catch(() => setView({ state: 'failed' }))
    }
    read()
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])

  if (view.state === 'none') return null
  const title =
    view.state !== 'confirm' ? 'Tautan dari email' : view.type === 'recovery' ? 'Atur sandi baru' : 'Tautan undangan'

  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-10 bg-surface-100">
      <div className="page space-y-3">
        <h1 className="text-2xl font-bold">{title}</h1>
        {view.state === 'checking' && <p>Memeriksa tautan…</p>}
        {view.state === 'failed' && (
          <p className="text-error">Tautan sudah dipakai, kedaluwarsa, atau tidak dikenali. Minta tautan baru.</p>
        )}
        {view.state === 'confirm' && (
          <>
            <p>
              Anda akan masuk sebagai <strong>{view.email}</strong>. Lanjutkan hanya bila ini email Anda.
            </p>
            <button
              className="btn btn-primary"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const result = await acceptLink(view.accessToken, view.refreshToken)
                  if (result?.failed) setView({ state: 'failed' })
                  else setView({ state: 'none' })
                })
              }
            >
              {pending ? 'Memproses…' : 'Lanjutkan'}
            </button>
          </>
        )}
        <button className="btn" onClick={() => setView({ state: 'none' })}>
          Batal
        </button>
      </div>
    </div>
  )
}
