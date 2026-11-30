'use server'

import { failure, invitationResult, text, type FormState } from '@/lib/form'
import { sendInvitationEmail } from '@/lib/supabase/admin'
import { requireUser } from '@/lib/supabase/server'

export async function createBusiness(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const email = text(data, 'owner_email')
  const { error } = await supabase.rpc('create_business', {
    business_name: text(data, 'business_name'),
    outlet_name: text(data, 'outlet_name'),
    outlet_code: text(data, 'outlet_code'),
    outlet_timezone: text(data, 'timezone'),
    owner_email: email,
  })
  if (error) return failure(error)
  return invitationResult(await sendInvitationEmail(email))
}
