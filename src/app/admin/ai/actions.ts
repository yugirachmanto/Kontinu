'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { failure, text, type FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'

const done = () => {
  revalidatePath('/admin/ai')
  redirect('/admin/ai')
}

/** "0,5" dan "0.5" sama-sama diterima; kosong berarti belum diisi. */
const price = (data: FormData, name: string) => {
  const value = text(data, name).replace(',', '.')
  return /^\d+(\.\d+)?$/.test(value) ? Number(value) : null
}

/** Simpan sambungan AI. Key diteruskan ke Vault dan tidak pernah dikirim balik ke layar. */
export async function saveAiKey(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('admin_save_ai_key', {
    target: text(data, 'target') || null,
    provider: text(data, 'provider'),
    label: text(data, 'label'),
    model: text(data, 'model'),
    price_in: price(data, 'price_in'),
    price_out: price(data, 'price_out'),
    api_key: text(data, 'api_key') || null,
  })
  if (error) return failure(error)
  return done()
}

export async function setAiRole(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('admin_set_ai_role', { target: text(data, 'target'), new_role: text(data, 'role') || null })
  if (error) return failure(error)
  return done()
}

export async function deleteAiKey(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('admin_delete_ai_key', { target: text(data, 'target') })
  if (error) return failure(error)
  return done()
}
