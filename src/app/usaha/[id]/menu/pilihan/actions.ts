'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { failure, text, type FormState } from '@/lib/form'
import { parsePrice } from '@/lib/menu'
import { requireUser } from '@/lib/supabase/server'

// Izin, usaha, dan langganan ditegakkan database; pesan di sini hanya agar jelas.
const noAccess: FormState = {
  ok: false,
  message: 'Tidak tersimpan. Anda tidak punya izin ubah menu, atau langganan POS tidak aktif.',
}

function explain(error: { code?: string; message: string }, duplicate = ''): FormState {
  if (error.code === '23505' && duplicate) return { ok: false, message: duplicate }
  if (error.code === '42501' && /row-level security/.test(error.message)) return noAccess
  return failure(error)
}

function done(data: FormData): never {
  const business = text(data, 'business')
  revalidatePath(`/usaha/${business}/menu`)
  revalidatePath(`/usaha/${business}/menu/pilihan`)
  redirect(`/usaha/${business}/menu/pilihan`)
}

/** Wajib dipilih atau tidak, dan paling banyak berapa. */
function readRule(data: FormData): { min_select: number; max_select: number } | FormState {
  const max = Number(text(data, 'max'))
  if (!Number.isInteger(max) || max < 1 || max > 20) {
    return { ok: false, message: 'Paling banyak dipilih harus angka 1 sampai 20.' }
  }
  return { min_select: text(data, 'required') === 'on' ? 1 : 0, max_select: max }
}

function readExtra(data: FormData): number | FormState {
  const extra = parsePrice(text(data, 'extra'))
  if (extra === undefined) return { ok: false, message: 'Tambahan harga harus angka rupiah tanpa koma, misalnya 3.000.' }
  return extra ?? 0
}

export async function addGroup(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama grup.' }
  const rule = readRule(data)
  if ('message' in rule) return rule
  const { error } = await supabase.from('modifier_groups').insert({ business_id: text(data, 'business'), name, ...rule })
  if (error) return explain(error, `Grup "${name}" sudah ada.`)
  done(data)
}

export async function updateGroup(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama grup.' }
  const rule = readRule(data)
  if ('message' in rule) return rule
  const { data: changed, error } = await supabase
    .from('modifier_groups')
    .update({ name, ...rule })
    .eq('business_id', text(data, 'business'))
    .eq('id', text(data, 'group'))
    .select('id')
  if (error) return explain(error, `Grup "${name}" sudah ada.`)
  if (!changed.length) return noAccess
  done(data)
}

export async function setGroupActive(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { data: changed, error } = await supabase
    .from('modifier_groups')
    .update({ active: text(data, 'active') === 'true' })
    .eq('business_id', text(data, 'business'))
    .eq('id', text(data, 'group'))
    .select('id')
  if (error) return explain(error)
  if (!changed.length) return noAccess
  done(data)
}

export async function addOption(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama pilihan.' }
  const extra = readExtra(data)
  if (typeof extra !== 'number') return extra
  const { error } = await supabase.from('modifiers').insert({
    business_id: text(data, 'business'),
    group_id: text(data, 'group'),
    name,
    extra_price: extra,
  })
  if (error) return explain(error, `Pilihan "${name}" sudah ada di grup ini.`)
  done(data)
}

export async function updateOption(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama pilihan.' }
  const extra = readExtra(data)
  if (typeof extra !== 'number') return extra
  const { data: changed, error } = await supabase
    .from('modifiers')
    .update({ name, extra_price: extra })
    .eq('business_id', text(data, 'business'))
    .eq('id', text(data, 'option'))
    .select('id')
  if (error) return explain(error, `Pilihan "${name}" sudah ada di grup ini.`)
  if (!changed.length) return noAccess
  done(data)
}

export async function setOptionActive(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { data: changed, error } = await supabase
    .from('modifiers')
    .update({ active: text(data, 'active') === 'true' })
    .eq('business_id', text(data, 'business'))
    .eq('id', text(data, 'option'))
    .select('id')
  if (error) return explain(error)
  if (!changed.length) return noAccess
  done(data)
}
