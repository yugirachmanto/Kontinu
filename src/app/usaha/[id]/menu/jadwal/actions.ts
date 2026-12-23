'use server'

import { revalidatePath } from 'next/cache'
import { failure, text, type FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'

/** Batalkan perubahan harga yang belum berlaku. Yang sudah berlaku jadi riwayat dan ditolak database. */
export async function cancelPriceChange(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const { error } = await supabase.rpc('cancel_menu_price', { target_change: text(data, 'change') })
  if (error) return failure(error)
  revalidatePath(`/usaha/${business}/menu/jadwal`)
  revalidatePath(`/usaha/${business}/menu`)
  return { ok: true, message: 'Perubahan harga dibatalkan.' }
}
