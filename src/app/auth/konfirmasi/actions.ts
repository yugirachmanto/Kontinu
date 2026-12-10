'use server'

import { redirect } from 'next/navigation'
import { text, type FormState } from '@/lib/form'
import { createClient } from '@/lib/supabase/server'

export async function confirmLink(_: FormState, data: FormData): Promise<FormState> {
  const type = text(data, 'type')
  if (type !== 'invite' && type !== 'recovery') return { ok: false, message: 'Tautan tidak dikenali.' }
  const supabase = await createClient()
  const { error } = await supabase.auth.verifyOtp({ type, token_hash: text(data, 'token_hash') })
  if (error)
    return {
      ok: false,
      message:
        type === 'invite'
          ? 'Tautan sudah dipakai atau kedaluwarsa. Minta pemilik usaha mengirim ulang undangan.'
          : 'Tautan sudah dipakai atau kedaluwarsa. Minta tautan baru di halaman Lupa Sandi.',
    }
  redirect(type === 'invite' ? '/atur-sandi?undangan=1' : '/atur-sandi')
}
