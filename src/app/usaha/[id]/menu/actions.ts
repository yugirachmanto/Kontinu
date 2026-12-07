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

/** Berhasil: tutup panel dengan kembali ke daftar menu. */
function done(data: FormData): never {
  const path = `/usaha/${text(data, 'business')}/menu`
  revalidatePath(path)
  redirect(path)
}

/** Harga dasar wajib, bilangan bulat rupiah, lebih dari nol. */
function readPrice(data: FormData): number | FormState {
  const price = parsePrice(text(data, 'price'))
  if (price === null) return { ok: false, message: 'Isi harga dasar.' }
  if (price === undefined || price <= 0) {
    return { ok: false, message: 'Harga harus angka rupiah tanpa koma dan lebih dari nol, misalnya 18.000.' }
  }
  return price
}

export async function addCategory(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama kategori.' }
  const { error } = await supabase.from('menu_categories').insert({ business_id: text(data, 'business'), name })
  if (error) return explain(error, `Kategori "${name}" sudah ada.`)
  done(data)
}

export async function updateCategory(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama kategori.' }
  const { data: changed, error } = await supabase
    .from('menu_categories')
    .update({ name })
    .eq('business_id', text(data, 'business'))
    .eq('id', text(data, 'category'))
    .select('id')
  if (error) return explain(error, `Kategori "${name}" sudah ada.`)
  if (!changed.length) return noAccess
  done(data)
}

export async function setCategoryActive(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { data: changed, error } = await supabase
    .from('menu_categories')
    .update({ active: text(data, 'active') === 'true' })
    .eq('business_id', text(data, 'business'))
    .eq('id', text(data, 'category'))
    .select('id')
  if (error) return explain(error)
  if (!changed.length) return noAccess
  done(data)
}

export async function deleteCategory(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { data: removed, error } = await supabase
    .from('menu_categories')
    .delete()
    .eq('business_id', text(data, 'business'))
    .eq('id', text(data, 'category'))
    .select('id')
  if (error) return explain(error)
  if (!removed.length) return noAccess
  done(data)
}

/** Samakan grup pilihan yang terpasang di satu menu dengan yang dicentang. */
async function syncGroups(
  supabase: Awaited<ReturnType<typeof requireUser>>['supabase'],
  business: string,
  item: string,
  wanted: string[],
): Promise<FormState | null> {
  const { data: current, error } = await supabase.from('item_modifier_groups').select('group_id').eq('menu_item_id', item)
  if (error) return explain(error)
  const have = new Set(current.map(row => row.group_id as string))
  const remove = [...have].filter(group => !wanted.includes(group))
  const add = wanted.filter(group => !have.has(group))
  if (remove.length) {
    const result = await supabase.from('item_modifier_groups').delete().eq('menu_item_id', item).in('group_id', remove)
    if (result.error) return explain(result.error)
  }
  if (add.length) {
    const result = await supabase
      .from('item_modifier_groups')
      .insert(add.map(group => ({ business_id: business, menu_item_id: item, group_id: group })))
    if (result.error) return explain(result.error)
  }
  return null
}

/** HPP boleh kosong; bila diisi, rupiah 0 sampai Rp100.000.000. */
function readCost(data: FormData): number | null | FormState {
  const cost = parsePrice(text(data, 'cost'))
  if (cost === null) return null
  if (cost === undefined || cost > 100_000_000) {
    return { ok: false, message: 'HPP harus angka rupiah tanpa koma, misalnya 6.500, atau dikosongkan.' }
  }
  return cost
}

/** Simpan HPP: kosong berarti dihapus. Kolom HPP hanya terbaca pemegang izin ubah menu. */
async function saveCost(supabase: Awaited<ReturnType<typeof requireUser>>['supabase'], business: string, item: string, cost: number | null) {
  if (cost === null) {
    const { error } = await supabase.from('menu_costs').delete().eq('business_id', business).eq('menu_item_id', item)
    return error
  }
  const { data: changed, error } = await supabase
    .from('menu_costs')
    .update({ cost, updated_at: new Date().toISOString() })
    .eq('business_id', business)
    .eq('menu_item_id', item)
    .select('menu_item_id')
  if (error || changed.length) return error
  return (await supabase.from('menu_costs').insert({ business_id: business, menu_item_id: item, cost })).error
}

const groupsFrom = (data: FormData) => data.getAll('group').map(String).filter(Boolean)

export async function addItem(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama menu.' }
  const price = readPrice(data)
  if (typeof price !== 'number') return price
  const cost = readCost(data)
  if (cost !== null && typeof cost !== 'number') return cost
  const { data: item, error } = await supabase
    .from('menu_items')
    .insert({ business_id: business, category_id: text(data, 'category'), name, price })
    .select('id')
    .single()
  if (error) return explain(error, `Menu "${name}" sudah ada.`)
  const costError = await saveCost(supabase, business, item.id, cost)
  if (costError) return { ok: false, message: `Menu tersimpan, tetapi HPP belum. ${failure(costError).message}` }
  const groups = await syncGroups(supabase, business, item.id, groupsFrom(data))
  if (groups) return { ok: false, message: `Menu tersimpan, tetapi pilihan tambahan belum terpasang. ${groups.message}` }
  done(data)
}

export async function updateItem(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const item = text(data, 'item')
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama menu.' }
  const price = readPrice(data)
  if (typeof price !== 'number') return price
  const cost = readCost(data)
  if (cost !== null && typeof cost !== 'number') return cost
  const { data: changed, error } = await supabase
    .from('menu_items')
    .update({ name, price, category_id: text(data, 'category') })
    .eq('business_id', business)
    .eq('id', item)
    .select('id')
  if (error) return explain(error, `Menu "${name}" sudah ada.`)
  if (!changed.length) return noAccess
  const costError = await saveCost(supabase, business, item, cost)
  if (costError) return { ok: false, message: `Menu tersimpan, tetapi HPP belum. ${failure(costError).message}` }
  const groups = await syncGroups(supabase, business, item, groupsFrom(data))
  if (groups) return { ok: false, message: `Menu tersimpan, tetapi pilihan tambahan belum terpasang. ${groups.message}` }
  done(data)
}

export async function setItemActive(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { data: changed, error } = await supabase
    .from('menu_items')
    .update({ active: text(data, 'active') === 'true' })
    .eq('business_id', text(data, 'business'))
    .eq('id', text(data, 'item'))
    .select('id')
  if (error) return explain(error)
  if (!changed.length) return noAccess
  done(data)
}
