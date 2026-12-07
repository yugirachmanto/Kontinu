'use client'

import { Eye, EyeOff } from 'lucide-react'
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
          className="absolute top-1 right-0 bottom-0 flex w-12 items-center justify-center text-ink-muted hover:text-ink"
          aria-label={visible ? 'Sembunyikan sandi' : 'Tampilkan sandi'}
          aria-pressed={visible}
          aria-controls={id}
          onClick={() => setVisible(v => !v)}
        >
          {visible ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
        </button>
      </div>
    </div>
  )
}
