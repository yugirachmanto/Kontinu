'use server'

import { redirect } from 'next/navigation'
import { failure, text, type FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'

export async function acceptInvitation(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { data: business, error } = await supabase.rpc('accept_invitation', { target_invitation: text(data, 'id') })
  if (error) return failure(error)
  redirect(`/usaha/${business}`)
}
