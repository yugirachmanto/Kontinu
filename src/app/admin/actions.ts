'use server'

import { blankCashRowMessage, isDefaultProfile, profileFromForm } from '@/lib/coa'
import { failure, invitationResult, text, type FormState } from '@/lib/form'
import { sendInvitationEmail } from '@/lib/supabase/admin'
import { requireUser } from '@/lib/supabase/server'

export async function createBusiness(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const email = text(data, 'owner_email')
  const blank = blankCashRowMessage(data)
  if (blank) return { ok: false, message: blank }
  const profile = profileFromForm(data)
  const { data: business, error } = await supabase.rpc('create_business', {
    business_name: text(data, 'business_name'),
    outlet_name: text(data, 'outlet_name'),
    outlet_code: text(data, 'outlet_code'),
    outlet_timezone: text(data, 'timezone'),
    owner_email: email,
  })
  if (error) return failure(error)
  // Profil keuangan disimpan sesudah usaha jadi. Bila gagal, usaha tetap ada dengan profil
  // bawaan dan undangan tetap dikirim; pemilik bisa melengkapinya di pengaturan usaha.
  let profileNote = ''
  if (!isDefaultProfile(profile)) {
    const saved = await supabase.rpc('set_business_profile', { target_business: business as string, profile })
    if (saved.error) profileNote = ` Profil keuangan belum tersimpan (${failure(saved.error).message}) dan bisa dilengkapi pemilik nanti.`
  }
  const result = invitationResult(await sendInvitationEmail(email))
  return profileNote ? { ok: false, message: result.message + profileNote } : result
}
