'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { failure, text, type FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'

// Izin, akses outlet, dan langganan ditegakkan database; pesan di sini hanya agar jelas.
const noAccess: FormState = {
  ok: false,
  message: 'Tidak tersimpan. Anda tidak punya izin atur meja di outlet ini, atau langganan POS tidak aktif.',
}

function explain(error: { code?: string; message: string }, duplicate: string): FormState {
  if (error.code === '23505') return { ok: false, message: duplicate }
  if (error.code === '42501' && /row-level security/.test(error.message)) return noAccess
  return failure(error)
}

/** Berhasil: tutup panel dengan kembali ke halaman meja outlet itu. */
function done(data: FormData): never {
  const path = `/usaha/${text(data, 'business')}/outlet/${text(data, 'outlet')}/meja`
  revalidatePath(path)
  redirect(path)
}

export async function addArea(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi label area.' }
  const { error } = await supabase
    .from('table_areas')
    .insert({ business_id: text(data, 'business'), outlet_id: text(data, 'outlet'), name })
  if (error) return explain(error, `Area "${name}" sudah ada di outlet ini.`)
  done(data)
}

export async function renameArea(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi label area.' }
  const { data: changed, error } = await supabase
    .from('table_areas')
    .update({ name })
    .eq('outlet_id', text(data, 'outlet'))
    .eq('id', text(data, 'area'))
    .select('id')
  if (error) return explain(error, `Area "${name}" sudah ada di outlet ini.`)
  if (!changed.length) return noAccess
  done(data)
}

export async function deleteArea(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { data: removed, error } = await supabase
    .from('table_areas')
    .delete()
    .eq('outlet_id', text(data, 'outlet'))
    .eq('id', text(data, 'area'))
    .select('id')
  if (error) return explain(error, '')
  if (!removed.length) return noAccess
  done(data)
}

export async function addTable(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama meja.' }
  const { error } = await supabase.from('dining_tables').insert({
    business_id: text(data, 'business'),
    outlet_id: text(data, 'outlet'),
    area_id: text(data, 'area'),
    name,
  })
  if (error) return explain(error, `Meja "${name}" sudah ada di outlet ini.`)
  done(data)
}

export async function updateTable(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama meja.' }
  const { data: changed, error } = await supabase
    .from('dining_tables')
    .update({ name, area_id: text(data, 'area') })
    .eq('outlet_id', text(data, 'outlet'))
    .eq('id', text(data, 'table'))
    .select('id')
  if (error) return explain(error, `Meja "${name}" sudah ada di outlet ini.`)
  if (!changed.length) return noAccess
  done(data)
}

export async function setTableActive(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { data: changed, error } = await supabase
    .from('dining_tables')
    .update({ active: text(data, 'active') === 'true' })
    .eq('outlet_id', text(data, 'outlet'))
    .eq('id', text(data, 'table'))
    .select('id')
  if (error) return explain(error, '')
  if (!changed.length) return noAccess
  done(data)
}
