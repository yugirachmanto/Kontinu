'use client'

import { Eye, EyeOff, Lock, Mail } from 'lucide-react'
import Link from 'next/link'
import { useActionState, useState } from 'react'
import { idle } from '@/lib/form'
import { signIn } from './actions'

export function SignInForm() {
  const [state, action, pending] = useActionState(signIn, idle)
  const [visible, setVisible] = useState(false)
  return (
    <form action={action} className="auth-card">
      <h1 className="auth-title">Masuk</h1>

      <label htmlFor="email" className="auth-label">
        Email
      </label>
      <div className="auth-input">
        <Mail className="auth-icon" aria-hidden="true" />
        <input
          id="email"
          className="auth-field"
          type="email"
          name="email"
          autoComplete="username"
          placeholder="nama@usaha.com"
          autoCapitalize="none"
          spellCheck={false}
          required
        />
      </div>

      <div className="auth-row mt-4">
        <label htmlFor="password" className="auth-label">
          Sandi
        </label>
        <Link href="/lupa-sandi" className="auth-link">
          Lupa Sandi?
        </Link>
      </div>
      <div className="auth-input">
        <Lock className="auth-icon" aria-hidden="true" />
        <input
          id="password"
          className="auth-field pr-11"
          type={visible ? 'text' : 'password'}
          name="password"
          autoComplete="current-password"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
        />
        <button
          type="button"
          className="auth-eye"
          aria-label={visible ? 'Sembunyikan sandi' : 'Tampilkan sandi'}
          aria-pressed={visible}
          aria-controls="password"
          onClick={() => setVisible(v => !v)}
        >
          {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </div>

      {state.message && (
        <p role="alert" className="small mt-4 text-error">
          {state.message}
        </p>
      )}
      <button className="auth-submit" disabled={pending}>
        {pending ? 'Memproses…' : 'Masuk'}
      </button>
    </form>
  )
}
