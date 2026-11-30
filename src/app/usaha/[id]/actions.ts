'use server'

import { revalidatePath } from 'next/cache'
import { failure, invitationResult, text, type FormState } from '@/lib/form'
import { sendInvitationEmail } from '@/lib/supabase/admin'
import { requireUser } from '@/lib/supabase/server'

export async function inviteMember(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const email = text(data, 'email')
  const { error } = await supabase.rpc('invite_member', {
    target_business: business,
    target_email: email,
    target_role: text(data, 'role'),
    target_outlets: data.getAll('outlet').map(String),
  })
  if (error) return failure(error)
  const sent = await sendInvitationEmail(email)
  revalidatePath(`/usaha/${business}`)
  return invitationResult(sent)
}

export async function revokeInvitation(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('revoke_invitation', { target_invitation: text(data, 'id') })
  if (error) return failure(error)
  revalidatePath(`/usaha/${text(data, 'business')}`)
  return { ok: true, message: 'Undangan dicabut.' }
}

export async function setMemberActive(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const { error } = await supabase.rpc('set_member_active', {
    target_business: business,
    target_user: text(data, 'user'),
    make_active: text(data, 'active') === 'true',
  })
  if (error) return failure(error)
  revalidatePath(`/usaha/${business}`)
  return { ok: true, message: 'Tersimpan.' }
}
