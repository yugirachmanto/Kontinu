'use server'

import { redirect } from 'next/navigation'
import { failure, text, type FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'

export async function setPassword(_: FormState, data: FormData): Promise<FormState> {
  const { supabase, user } = await requireUser()
  const password = String(data.get('password') ?? '')
  if (!text(data, 'full_name')) return { ok: false, message: 'Isi nama Anda.' }
  if (password.length < 10) return { ok: false, message: 'Sandi minimal 10 karakter.' }

  const profile = await supabase
    .from('profiles')
    .update({ full_name: text(data, 'full_name') })
    .eq('user_id', user.id)
  if (profile.error) return failure(profile.error)
  const { error } = await supabase.auth.updateUser({ password })
  if (error) return { ok: false, message: 'Sandi ditolak. Pakai sandi lain yang lebih kuat.' }

  // Dari undangan: tombolnya "Terima dan Atur Sandi", jadi undangan yang hanya satu langsung diterima
  // dan orangnya masuk ke usaha itu. Lebih dari satu undangan dipilih di beranda.
  if (text(data, 'flow') === 'invite') {
    const { data: invitations } = await supabase.rpc('my_invitations')
    const list = (invitations ?? []) as { id: string }[]
    if (list.length === 1) {
      const { data: business, error: acceptError } = await supabase.rpc('accept_invitation', { target_invitation: list[0]!.id })
      if (!acceptError && business) redirect(`/usaha/${business}`)
    }
  }
  redirect('/')
}
