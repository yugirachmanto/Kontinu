'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { failure, text, type FormState } from '@/lib/form'
import { identityModes } from '@/lib/customer'
import { isAddableKind, parseMdr } from '@/lib/payment-methods'
import { requireUser } from '@/lib/supabase/server'

// Izin, akses outlet, dan langganan ditegakkan database; pesan di sini hanya agar jelas.
const noAccess: FormState = {
  ok: false,
  message: 'Tidak tersimpan. Anda tidak punya izin atur pajak & service, atau langganan POS tidak aktif.',
}

const mdrInvalid: FormState = { ok: false, message: 'MDR perkiraan diisi 0 sampai 100, paling banyak dua angka di belakang koma. Contoh: 0,7.' }

function explain(error: { code?: string; message: string }, duplicate = ''): FormState {
  if (error.code === '23505' && duplicate) return { ok: false, message: duplicate }
  if (error.code === '42501' && /row-level security/.test(error.message)) return noAccess
  return failure(error)
}

function done(data: FormData): never {
  const path = `/usaha/${text(data, 'business')}/metode-bayar`
  revalidatePath(path)
  redirect(path)
}

type Client = Awaited<ReturnType<typeof requireUser>>['supabase']

/** Samakan outlet tempat metode aktif dengan yang dicentang, hanya untuk outlet yang terlihat oleh pengguna. */
async function syncOutlets(supabase: Client, business: string, method: string, data: FormData): Promise<FormState | null> {
  const shown = data.getAll('shown').map(String)
  if (!shown.length) return null
  const wanted = new Set(data.getAll('outlet').map(String))
  const { data: current, error } = await supabase.from('outlet_payment_methods').select('outlet_id').eq('method_id', method)
  if (error) return explain(error)
  const have = new Set(current.map(row => row.outlet_id as string))
  const add = shown.filter(o => wanted.has(o) && !have.has(o))
  const remove = shown.filter(o => !wanted.has(o) && have.has(o))
  if (add.length) {
    const result = await supabase
      .from('outlet_payment_methods')
      .insert(add.map(outlet => ({ business_id: business, outlet_id: outlet, method_id: method })))
    if (result.error) return explain(result.error)
  }
  if (remove.length) {
    const result = await supabase
      .from('outlet_payment_methods')
      .delete()
      .eq('method_id', method)
      .in('outlet_id', remove)
      .select('outlet_id')
    if (result.error) return explain(result.error)
    if (result.data.length !== remove.length) return noAccess
  }
  return null
}

/** Tunai aktif per outlet disimpan di pengaturan outlet, bukan di daftar metode outlet. */
async function syncCash(supabase: Client, data: FormData): Promise<FormState | null> {
  const shown = data.getAll('shown').map(String)
  if (!shown.length) return null
  const wanted = new Set(data.getAll('outlet').map(String))
  for (const enabled of [true, false]) {
    const outlets = shown.filter(o => wanted.has(o) === enabled)
    if (!outlets.length) continue
    const result = await supabase.from('charge_settings').update({ cash_enabled: enabled }).in('outlet_id', outlets).select('outlet_id')
    if (result.error) return explain(result.error)
    if (result.data.length !== outlets.length) return noAccess
  }
  return null
}

export async function addMethod(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const name = text(data, 'name')
  const kind = text(data, 'kind')
  if (!name) return { ok: false, message: 'Isi nama metode.' }
  if (!isAddableKind(kind)) return { ok: false, message: 'Pilih jenis metode.' }
  const mdr = data.has('mdr') ? parseMdr(text(data, 'mdr')) : 0
  if (mdr === null) return mdrInvalid
  const { data: method, error } = await supabase
    .from('payment_methods')
    .insert({ business_id: business, name, kind })
    .select('id')
    .single()
  if (error) return explain(error, `Metode "${name}" sudah ada.`)
  if (mdr > 0) {
    const result = await supabase.from('payment_methods').update({ mdr_estimate_pct: mdr }).eq('id', method.id)
    if (result.error) return { ok: false, message: 'Metode tersimpan, tetapi MDR perkiraan belum. Ubah metode lalu simpan lagi.' }
  }
  const outlets = await syncOutlets(supabase, business, method.id, data)
  if (outlets) return { ok: false, message: `Metode tersimpan, tetapi outlet belum diaktifkan. ${outlets.message}` }
  done(data)
}

export async function updateMethod(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const method = text(data, 'method')
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama metode.' }
  // Isian MDR hanya ada untuk metode non-tunai selain Lewat Kanal.
  const mdr = data.has('mdr') ? parseMdr(text(data, 'mdr')) : undefined
  if (mdr === null) return mdrInvalid
  const { data: changed, error } = await supabase
    .from('payment_methods')
    .update(mdr === undefined ? { name } : { name, mdr_estimate_pct: mdr })
    .eq('business_id', business)
    .eq('id', method)
    .select('id')
  if (error) return explain(error, `Metode "${name}" sudah ada.`)
  if (!changed.length) return noAccess
  const { data: row } = await supabase.from('payment_methods').select('kind').eq('id', method).maybeSingle()
  // Lewat Kanal selalu ada; Tunai diatur per outlet lewat pengaturan outlet.
  const outlets =
    row?.kind === 'channel' ? null : row?.kind === 'cash' ? await syncCash(supabase, data) : await syncOutlets(supabase, business, method, data)
  if (outlets) return { ok: false, message: `Nama tersimpan, tetapi outlet belum berubah. ${outlets.message}` }
  done(data)
}

export async function deleteMethod(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { data: removed, error } = await supabase
    .from('payment_methods')
    .delete()
    .eq('business_id', text(data, 'business'))
    .eq('id', text(data, 'method'))
    .select('id')
  if (error) return explain(error)
  if (!removed.length) return noAccess
  done(data)
}

/** Aturan identitas pelanggan di layar Bayar kasir, untuk seluruh usaha. */
export async function setIdentityMode(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const mode = text(data, 'mode')
  if (!identityModes.some(m => m.value === mode)) return { ok: false, message: 'Pilih aturan identitas pelanggan.' }
  const { error } = await supabase.rpc('set_customer_identity_mode', { target_business: text(data, 'business'), mode })
  if (error) return failure(error)
  revalidatePath(`/usaha/${text(data, 'business')}/metode-bayar`)
  return { ok: true, message: 'Tersimpan. Kasir memakai aturan baru setelah tersambung ke internet.' }
}
