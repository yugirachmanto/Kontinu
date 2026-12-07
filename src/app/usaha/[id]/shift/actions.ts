'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { failure, text, type FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'

// Izin, akses outlet, dan langganan diperiksa fungsi database.
export async function closeBusinessDay(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('close_business_day', { target_outlet: text(data, 'outlet') })
  if (error) return failure(error)
  const path = `/usaha/${text(data, 'business')}/shift`
  revalidatePath(path)
  redirect(`${path}?outlet=${text(data, 'outlet')}`)
}
