'use client'

import Link from 'next/link'
import { useEffect, useState, useTransition } from 'react'
import { acceptLink, inspectLink, type LinkOwner } from '@/app/auth/link-actions'
import { AuthEmail, AuthShell, AuthSteps } from '@/components/auth-shell'
import { parseAuthLink } from '@/lib/auth-link'
import { roleName } from '@/lib/roles'

type Confirm = { state: 'confirm'; type: 'invite' | 'recovery'; accessToken: string; refreshToken: string } & LinkOwner
type View = { state: 'none' | 'checking' | 'failed' } | Confirm

/**
 * Dipasang di semua halaman: tautan undangan dan lupa sandi bisa mendarat di mana saja.
 * Sesi baru dibuat hanya setelah orangnya melihat email tujuan dan menekan tombolnya,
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
        .then(owner =>
          setView(
            owner
              ? { state: 'confirm', type: link.type, accessToken: link.accessToken, refreshToken: link.refreshToken, ...owner }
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
  const close = () => setView({ state: 'none' })
  const accept = ({ accessToken, refreshToken, type }: Confirm) =>
    start(async () => {
      const result = await acceptLink(accessToken, refreshToken, type)
      setView({ state: result?.failed ? 'failed' : 'none' })
    })

  let label = 'Tautan dari Email'
  let body: React.ReactNode
  if (view.state === 'checking') {
    body = (
      <>
        <h1 className="auth-title">Memeriksa Tautan</h1>
        <p className="text-ink-muted" role="status">
          Sebentar, tautan dari email sedang diperiksa…
        </p>
      </>
    )
  } else if (view.state === 'failed') {
    label = 'Tautan Tidak Berlaku'
    body = (
      <>
        <h1 className="auth-title">Tautan Tidak Berlaku</h1>
        <p className="auth-lead">Tautan sudah dipakai, kedaluwarsa, atau tidak lengkap. Tautan dari email hanya bisa dipakai sekali.</p>
        <ul className="auth-invites mt-5 text-sm">
          <li>
            <strong className="block">Dari email undangan?</strong>
            <span className="text-ink-muted">Minta pemilik usaha membatalkan undangan lalu mengirimnya lagi.</span>
          </li>
          <li>
            <strong className="block">Dari email lupa sandi?</strong>
            <span className="text-ink-muted">Minta tautan baru; tautan lama otomatis tidak berlaku.</span>
          </li>
        </ul>
        <Link href="/lupa-sandi" className="auth-submit grid place-items-center" onClick={close}>
          Kirim Tautan Baru
        </Link>
        <p className="auth-note">
          <Link href="/masuk" onClick={close}>
            Ke Halaman Masuk
          </Link>
        </p>
      </>
    )
  } else if ((view as Confirm).type === 'invite') {
    const confirm = view as Confirm
    const [first, ...more] = confirm.invitations
    label = 'Tautan Undangan'
    body = (
      <>
        <AuthSteps current={0} />
        {first && more.length === 0 ? (
          <>
            <h1 className="auth-title">Anda diundang ke {first.business_name}</h1>
            <p className="auth-lead">Sebagai {roleName[first.role]}. Konfirmasi email Anda untuk mulai.</p>
          </>
        ) : first ? (
          <>
            <h1 className="auth-title">Anda punya {confirm.invitations.length} undangan</h1>
            <ul className="auth-invites">
              {confirm.invitations.map((invitation, i) => (
                <li key={i}>
                  <strong className="block">{invitation.business_name}</strong>
                  <span className="small text-ink-muted">sebagai {roleName[invitation.role]}</span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <h1 className="auth-title">Selamat datang di Kontinu</h1>
            <p className="auth-lead">Undangan untuk email ini sudah dibatalkan atau kedaluwarsa. Anda tetap bisa mengatur sandi akun.</p>
          </>
        )}
        <AuthEmail label="Masuk sebagai" email={confirm.email} />
        <button className="auth-submit" disabled={pending} onClick={() => accept(confirm)}>
          {pending ? 'Memproses…' : first ? 'Terima dan Atur Sandi' : 'Lanjutkan dan Atur Sandi'}
        </button>
        <p className="auth-note">
          Bukan email Anda?{' '}
          <button type="button" onClick={close}>
            Tutup halaman ini
          </button>
        </p>
      </>
    )
  } else {
    const confirm = view as Confirm
    label = 'Atur Sandi Baru'
    body = (
      <>
        <h1 className="auth-title">Atur Sandi Baru</h1>
        <p className="auth-lead">Tautan lupa sandi untuk akun ini.</p>
        <AuthEmail label="Akun" email={confirm.email} />
        <button className="auth-submit" disabled={pending} onClick={() => accept(confirm)}>
          {pending ? 'Memproses…' : 'Lanjutkan'}
        </button>
        <p className="auth-note">
          Bukan email Anda?{' '}
          <button type="button" onClick={close}>
            Tutup halaman ini
          </button>
        </p>
      </>
    )
  }

  return (
    <div role="dialog" aria-modal="true" aria-label={label} className="fixed inset-0 z-10 overflow-y-auto bg-surface-100">
      <AuthShell>
        <div className="auth-card">{body}</div>
      </AuthShell>
    </div>
  )
}
