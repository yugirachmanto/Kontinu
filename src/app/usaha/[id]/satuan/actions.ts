'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { text, type FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'
import { explainItemError, noItemAccess as noAccess } from '../item/errors'

function done(business: string): never {
  const path = `/usaha/${business}/satuan`
  revalidatePath(path)
  redirect(path)
}

export async function addUom(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  // Nama satuan selalu huruf besar (database juga memaksanya).
  const name = text(data, 'name').toUpperCase()
  if (!name) return { ok: false, message: 'Isi nama satuan.' }
  const { data: last } = await supabase.from('uoms').select('position').eq('business_id', business).order('position', { ascending: false }).limit(1)
  const { error } = await supabase.from('uoms').insert({ business_id: business, name, position: (last?.[0]?.position ?? 0) + 1 })
  if (error) return explainItemError(error, `Satuan "${name}" sudah ada.`)
  done(business)
}

export async function updateUom(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  // Nama satuan selalu huruf besar (database juga memaksanya).
  const name = text(data, 'name').toUpperCase()
  if (!name) return { ok: false, message: 'Isi nama satuan.' }
  const { data: changed, error } = await supabase
    .from('uoms')
    .update({ name, active: data.get('active') === 'on' })
    .eq('business_id', business)
    .eq('id', text(data, 'uom'))
    .select('id')
  if (error) return explainItemError(error, `Satuan "${name}" sudah ada.`)
  if (!changed.length) return noAccess
  done(business)
}

/** Tambah satuan dari form item ("+ Tambah Satuan" di daftar pilihan); tidak pindah halaman. */
export async function quickAddUom(business: string, name: string): Promise<{ ok: true; id: string; name: string } | { ok: false; message: string }> {
  const { supabase } = await requireUser()
  const clean = name.trim().toUpperCase()
  if (!clean) return { ok: false, message: 'Isi nama satuan.' }
  if (clean.length > 20) return { ok: false, message: 'Nama satuan paling panjang 20 karakter.' }
  const { data: last } = await supabase.from('uoms').select('position').eq('business_id', business).order('position', { ascending: false }).limit(1)
  const { data: row, error } = await supabase
    .from('uoms')
    .insert({ business_id: business, name: clean, position: (last?.[0]?.position ?? 0) + 1 })
    .select('id, name')
    .single()
  if (error) {
    const explained = explainItemError(error, `Satuan "${clean}" sudah ada.`)
    return { ok: false, message: explained.message }
  }
  revalidatePath(`/usaha/${business}/satuan`)
  return { ok: true, id: row.id as string, name: row.name as string }
}
