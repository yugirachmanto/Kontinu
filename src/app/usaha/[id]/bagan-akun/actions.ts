'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { failure, text, type FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'

// Hanya pemilik usaha dengan langganan aktif yang bisa mengubah; ditegakkan database.
const noAccess: FormState = {
  ok: false,
  message: 'Tidak tersimpan. Hanya pemilik usaha yang bisa mengubah Bagan Akun, selama langganan aktif.',
}

function explain(error: { code?: string; message: string }): FormState {
  if (error.code === '42501' && /row-level security|permission denied/.test(error.message)) return noAccess
  return failure(error)
}

function done(data: FormData, page = ''): never {
  const path = `/usaha/${text(data, 'business')}/bagan-akun${page}`
  revalidatePath(path)
  redirect(path)
}

export async function addAccount(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { error } = await supabase
    .from('coa_accounts')
    .insert({ business_id: text(data, 'business'), parent_id: text(data, 'parent'), name: text(data, 'name') })
  if (error) return explain(error)
  done(data)
}

export async function updateAccount(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { data: rows, error } = await supabase
    .from('coa_accounts')
    .update({ name: text(data, 'name'), active: data.get('active') === 'on' })
    .eq('business_id', text(data, 'business'))
    .eq('id', text(data, 'account'))
    .select('id')
  if (error) return explain(error)
  if (!rows.length) return noAccess
  done(data)
}

/** Simpan peran yang berubah saja: isian role:<peran> dibanding was:<peran>. */
export async function saveRoles(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  for (const [key, value] of data.entries()) {
    if (!key.startsWith('role:')) continue
    const role = key.slice(5)
    const account = String(value)
    if (!account || account === text(data, `was:${role}`)) continue
    const { data: rows, error } = await supabase
      .from('coa_roles')
      .update({ account_id: account })
      .eq('business_id', business)
      .eq('role', role)
      .select('role')
    if (error) return explain(error)
    if (!rows.length) return noAccess
  }
  done(data, '/peran')
}

/** Metode bayar ke akun: kosong = kembali ke akun bawaan menurut jenisnya. */
export async function saveMethodAccounts(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  for (const [key, value] of data.entries()) {
    if (!key.startsWith('method:')) continue
    const method = key.slice(7)
    const account = String(value)
    const was = text(data, `was:${method}`)
    if (account === was) continue
    const result = !account
      ? await supabase.from('payment_method_accounts').delete().eq('business_id', business).eq('method_id', method)
      : was
        ? await supabase.from('payment_method_accounts').update({ account_id: account }).eq('business_id', business).eq('method_id', method)
        : await supabase.from('payment_method_accounts').insert({ business_id: business, method_id: method, account_id: account })
    if (result.error) return explain(result.error)
  }
  done(data, '/metode-bayar')
}

export async function postDraft(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('post_journal_draft', { target_draft: text(data, 'draft') })
  if (error) return failure(error)
  done(data, '/draf-jurnal')
}

export async function rejectDraft(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('reject_journal_draft', { target_draft: text(data, 'draft'), why: text(data, 'why') })
  if (error) return failure(error)
  done(data, '/draf-jurnal')
}
