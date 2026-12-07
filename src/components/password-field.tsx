'use client'

import { useId, useState } from 'react'

interface Props {
  label: string
  name: string
  autoComplete: 'current-password' | 'new-password'
  minLength?: number
}

/**
 * Field sandi dengan tombol mata untuk menampilkan isinya.
 * Label memakai htmlFor, bukan membungkus, karena tombol di dalam label ikut terhitung sebagai kontrolnya.
 */
export function PasswordField({ label, name, autoComplete, minLength }: Props) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  return (
    <div>
      <label htmlFor={id} className="block">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          className="field pr-12"
          type={visible ? 'text' : 'password'}
          name={name}
          autoComplete={autoComplete}
          minLength={minLength}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
        />
        <button
          type="button"
          className="absolute top-0 right-0 flex h-12 w-12 items-center justify-center text-ink-muted hover:text-ink"
          aria-label={visible ? 'Sembunyikan sandi' : 'Tampilkan sandi'}
          aria-pressed={visible}
          aria-controls={id}
          onClick={() => setVisible(v => !v)}
        >
          <EyeIcon crossed={visible} />
        </button>
      </div>
    </div>
  )
}

function EyeIcon({ crossed }: { crossed: boolean }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
      {crossed && <path d="M3 3l18 18" />}
    </svg>
  )
}
