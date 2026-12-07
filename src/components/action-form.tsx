'use client'

import { useActionState, type ReactNode } from 'react'
import { idle, type FormState } from '@/lib/form'

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'danger-solid'

const variantClass: Record<ButtonVariant, string> = {
  primary: 'btn btn-primary',
  secondary: 'btn',
  danger: 'btn btn-danger',
  'danger-solid': 'btn btn-danger-solid',
}

interface Props {
  action: (state: FormState, data: FormData) => Promise<FormState>
  submit: string
  /** Lama: primary={false} sama dengan variant="secondary". */
  primary?: boolean
  variant?: ButtonVariant
  /** Tombol selebar form; dipakai di halaman masuk dan sejenisnya. */
  block?: boolean
  /** Tombol lain di samping tombol kirim, misalnya Batal. */
  extra?: ReactNode
  children?: ReactNode
}

export function ActionForm({ action, submit, primary = true, variant, block = false, extra, children }: Props) {
  const [state, formAction, pending] = useActionState(action, idle)
  const look = variant ?? (primary ? 'primary' : 'secondary')
  return (
    <form action={formAction} className="space-y-4">
      {children}
      {state.message && (
        <p role="status" className={state.ok ? 'small text-brand-strong' : 'small text-error'}>
          {state.message}
        </p>
      )}
      <div className={block ? '' : 'flex flex-wrap justify-end gap-2'}>
        {extra}
        <button className={`${variantClass[look]}${block ? ' btn-block btn-lg' : ''}`} disabled={pending}>
          {pending ? 'Memproses…' : submit}
        </button>
      </div>
    </form>
  )
}
