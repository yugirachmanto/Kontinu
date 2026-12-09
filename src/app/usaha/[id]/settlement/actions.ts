'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { failure, text, type FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'

const back = (data: FormData) => {
  const path = `/usaha/${text(data, 'business')}/settlement`
  revalidatePath(path)
  revalidatePath(`/usaha/${text(data, 'business')}/shift`)
  revalidatePath(`/usaha/${text(data, 'business')}/penjualan`)
  redirect(`${path}?outlet=${text(data, 'outlet')}&hari=${text(data, 'day')}`)
}

// Izin, akses outlet, langganan, dan daftar syarat diperiksa fungsi database.
export async function settleDay(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('settle_day', {
    target_day: text(data, 'day'),
    cash_note: text(data, 'note') || null,
    confirm_unknown: data.get('confirm') === 'on',
  })
  if (error) return failure(error)
  back(data)
  return { ok: true, message: '' }
}

export async function reopenDay(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('reopen_day', { target_day: text(data, 'day'), reason: text(data, 'reason') })
  if (error) return failure(error)
  back(data)
  return { ok: true, message: '' }
}
