'use server'

import { redirect } from 'next/navigation'
import { text, type FormState } from '@/lib/form'
import { createClient } from '@/lib/supabase/server'

export async function signIn(_: FormState, data: FormData): Promise<FormState> {
  const supabase = await createClient()
  const { error } = await supabase.auth.signInWithPassword({
    email: text(data, 'email'),
    password: String(data.get('password') ?? ''),
  })
  if (error) return { ok: false, message: 'Email atau sandi salah.' }
  redirect('/')
}

export async function signOut() {
  const supabase = await createClient()
  await supabase.auth.signOut()
  redirect('/masuk')
}
