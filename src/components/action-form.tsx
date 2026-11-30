'use client'

import { useActionState, type ReactNode } from 'react'
import { idle, type FormState } from '@/lib/form'

interface Props {
  action: (state: FormState, data: FormData) => Promise<FormState>
  submit: string
  primary?: boolean
  children?: ReactNode
}

export function ActionForm({ action, submit, primary = true, children }: Props) {
  const [state, formAction, pending] = useActionState(action, idle)
  return (
    <form action={formAction} className="space-y-3">
      {children}
      <button className={primary ? 'btn btn-primary' : 'btn'} disabled={pending}>
        {pending ? 'Memproses…' : submit}
      </button>
      {state.message && (
        <p role="status" className={state.ok ? 'text-brand-strong' : 'text-error'}>
          {state.message}
        </p>
      )}
    </form>
  )
}
