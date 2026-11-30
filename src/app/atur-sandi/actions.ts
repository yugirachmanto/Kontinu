'use server'

import { redirect } from 'next/navigation'
import { failure, text, type FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'

export async function setPassword(_: FormState, data: FormData): Promise<FormState> {
  const { supabase, user } = await requireUser()
  const password = String(data.get('password') ?? '')
  if (password.length < 10) return { ok: false, message: 'Sandi minimal 10 karakter.' }

  const profile = await supabase.from('profiles').update({ full_name: text(data, 'full_name') }).eq('user_id', user.id)
  if (profile.error) return failure(profile.error)
  const { error } = await supabase.auth.updateUser({ password })
  if (error) return { ok: false, message: 'Sandi ditolak. Pakai sandi lain yang lebih kuat.' }
  redirect('/')
}
