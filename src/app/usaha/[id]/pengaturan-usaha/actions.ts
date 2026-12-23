'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { blankCashRowMessage, profileFromForm } from '@/lib/coa'
import { failure, text, type FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'

export async function renameBusiness(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama usaha.' }
  const { error } = await supabase.rpc('rename_business', { target_business: business, new_name: name })
  if (error) return failure(error)
  revalidatePath(`/usaha/${business}`, 'layout')
  redirect(`/usaha/${business}/pengaturan-usaha?simpan=nama`)
}

export async function saveFinanceProfile(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const blank = blankCashRowMessage(data)
  if (blank) return { ok: false, message: blank }
  const { error } = await supabase.rpc('set_business_profile', { target_business: business, profile: profileFromForm(data) })
  if (error) return failure(error)
  revalidatePath(`/usaha/${business}`, 'layout')
  // Muat ulang supaya rekening baru membawa id-nya dan tidak tersimpan dua kali.
  redirect(`/usaha/${business}/pengaturan-usaha?simpan=ok`)
}
