'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { blankCashRowMessage, profileFromForm } from '@/lib/coa'
import { failure, text, type FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'

export async function saveFinanceProfile(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const blank = blankCashRowMessage(data)
  if (blank) return { ok: false, message: blank }
  const { error } = await supabase.rpc('set_business_profile', { target_business: business, profile: profileFromForm(data) })
  if (error) return failure(error)
  revalidatePath(`/usaha/${business}`, 'layout')
  // Muat ulang supaya rekening baru membawa id-nya dan tidak tersimpan dua kali.
  redirect(`/usaha/${business}/profil-keuangan?simpan=ok`)
}
