'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { failure, text, type FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'

// Izin dan langganan ditegakkan database; pesan di sini hanya agar jelas.
const noAccess: FormState = {
  ok: false,
  message: 'Tidak tersimpan. Anda tidak punya izin atur pajak & service, atau langganan POS tidak aktif.',
}

function explain(error: { code?: string; message: string }, name = ''): FormState {
  if (error.code === '23505' && name) return { ok: false, message: `Jenis "${name}" sudah ada.` }
  if (error.code === '42501' && /row-level security/.test(error.message)) return noAccess
  return failure(error)
}

function done(data: FormData): never {
  const path = `/usaha/${text(data, 'business')}/compliment`
  revalidatePath(path)
  redirect(path)
}

export async function addType(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama jenis.' }
  const { error } = await supabase.from('compliment_types').insert({ business_id: text(data, 'business'), name })
  if (error) return explain(error, name)
  done(data)
}

export async function renameType(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama jenis.' }
  const { data: changed, error } = await supabase
    .from('compliment_types')
    .update({ name })
    .eq('business_id', text(data, 'business'))
    .eq('id', text(data, 'type'))
    .select('id')
  if (error) return explain(error, name)
  if (!changed.length) return noAccess
  done(data)
}

export async function setTypeActive(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { data: changed, error } = await supabase
    .from('compliment_types')
    .update({ active: text(data, 'active') === 'true' })
    .eq('business_id', text(data, 'business'))
    .eq('id', text(data, 'type'))
    .select('id')
  if (error) return explain(error)
  if (!changed.length) return noAccess
  done(data)
}
