'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { text, type FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'
import { explainItemError, noItemAccess } from '../errors'

/**
 * Perlakuan biaya dan akunnya (hanya kategori): Persediaan memakai akun persediaan, Langsung
 * Dibebankan memakai akun beban. Akun perlakuan yang lain dikosongkan.
 */
function treatmentFields(data: FormData) {
  const treatment = text(data, 'treatment') === 'expense' ? 'expense' : 'inventory'
  return {
    cost_treatment: treatment,
    inventory_account_id: treatment === 'inventory' ? text(data, 'account') || null : null,
    expense_account_id: treatment === 'expense' ? text(data, 'expense_account') || null : null,
  }
}

function done(business: string): never {
  const path = `/usaha/${business}/item/kategori`
  revalidatePath(path)
  revalidatePath(`/usaha/${business}/item`)
  redirect(path)
}

export async function addCategory(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const name = text(data, 'name')
  const parent = text(data, 'parent') || null
  if (!name) return { ok: false, message: parent ? 'Isi nama subkategori.' : 'Isi nama kategori.' }
  const { data: last } = await supabase
    .from('item_categories')
    .select('position')
    .eq('business_id', business)
    .order('position', { ascending: false })
    .limit(1)
  const { error } = await supabase
    .from('item_categories')
    .insert({ business_id: business, parent_id: parent, name, ...(parent ? {} : treatmentFields(data)), position: (last?.[0]?.position ?? 0) + 1 })
  if (error) return explainItemError(error, `"${name}" sudah ada.`)
  done(business)
}

export async function updateCategory(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama.' }
  const change: Record<string, unknown> = { name, active: data.get('active') === 'on' }
  // Perlakuan biaya dan akun hanya di kategori; subkategori ikut induknya.
  if (data.has('treatment')) Object.assign(change, treatmentFields(data))
  const { data: changed, error } = await supabase
    .from('item_categories')
    .update(change)
    .eq('business_id', business)
    .eq('id', text(data, 'category'))
    .select('id')
  if (error) return explainItemError(error, `"${name}" sudah ada.`)
  if (!changed.length) return noItemAccess
  done(business)
}
