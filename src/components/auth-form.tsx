'use client'

import { Eye, EyeOff, Lock } from 'lucide-react'
import { useActionState, useId, useState } from 'react'
import { idle, type FormState } from '@/lib/form'

/** Form di kartu halaman masuk: isi, pesan, lalu satu tombol utama. Pesan berhasil menggantikan form. */
export function AuthForm({
  action,
  submit,
  children,
}: {
  action: (state: FormState, data: FormData) => Promise<FormState>
  submit: string
  children?: React.ReactNode
}) {
  const [state, run, pending] = useActionState(action, idle)
  if (state.ok)
    return (
      <p role="status" className="auth-success">
        {state.message}
      </p>
    )
  return (
    <form action={run}>
      {children}
      {state.message && (
        <p role="alert" className="small mt-4 text-error">
          {state.message}
        </p>
      )}
      <button className="auth-submit" disabled={pending}>
        {pending ? 'Memproses…' : submit}
      </button>
    </form>
  )
}

/** Field dengan ikon di kiri, gaya halaman masuk. */
export function AuthInput({
  label,
  icon,
  className = 'mt-4',
  ...input
}: { label: string; icon: React.ReactNode; className?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const id = useId()
  return (
    <div className={className}>
      <label htmlFor={id} className="auth-label">
        {label}
      </label>
      <div className="auth-input">
        {icon}
        <input id={id} className="auth-field" {...input} />
      </div>
    </div>
  )
}

/** Field sandi baru dengan tombol mata. */
export function AuthPassword({ label, hint }: { label: string; hint?: string }) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  return (
    <div className="mt-4">
      <label htmlFor={id} className="auth-label">
        {label}
      </label>
      <div className="auth-input">
        <Lock className="auth-icon" aria-hidden="true" />
        <input
          id={id}
          className="auth-field pr-11"
          type={visible ? 'text' : 'password'}
          name="password"
          autoComplete="new-password"
          minLength={10}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          aria-describedby={hint ? `${id}-hint` : undefined}
        />
        <button
          type="button"
          className="auth-eye"
          aria-label={visible ? 'Sembunyikan sandi' : 'Tampilkan sandi'}
          aria-pressed={visible}
          aria-controls={id}
          onClick={() => setVisible(v => !v)}
        >
          {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </div>
      {hint && (
        <p id={`${id}-hint`} className="auth-hint">
          {hint}
        </p>
      )}
    </div>
  )
}
