'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { text, type FormState } from '@/lib/form'
import type { ImportPayload } from '@/lib/items'
import { requireUser } from '@/lib/supabase/server'
import { explainItemError, noItemAccess } from './errors'

const base = (business: string) => `/usaha/${business}/item`

function back(business: string, item?: string): never {
  revalidatePath(base(business))
  redirect(item ? `${base(business)}?item=${item}` : base(business))
}

/** Isi pecahan dengan koma atau titik ribuan: "5.000" atau "2,5". */
function parseFactor(value: string): number | null {
  const clean = value.replace(/\s/g, '')
  const normalized = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(clean) ? clean.replace(/\./g, '').replace(',', '.') : clean.replace(',', '.')
  const n = Number(normalized)
  return Number.isFinite(n) && n > 0 && n < 1e10 ? Math.round(n * 10_000) / 10_000 : null
}

export async function saveItem(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const item = text(data, 'item')
  const fields = {
    code: text(data, 'code'),
    name: text(data, 'name'),
    category_id: text(data, 'category'),
    subcategory_id: text(data, 'subcategory') || null,
    stock_uom_id: text(data, 'stock_uom'),
    active: item ? data.get('active') === 'on' : true,
  }
  if (!fields.code) return { ok: false, message: 'Isi kode item.' }
  if (!fields.name) return { ok: false, message: 'Isi nama item.' }
  if (!fields.category_id) return { ok: false, message: 'Pilih kategori.' }
  if (!fields.stock_uom_id) return { ok: false, message: 'Pilih satuan stok.' }
  const duplicate = `Kode "${fields.code}" sudah dipakai item lain.`
  if (!item) {
    const { data: row, error } = await supabase
      .from('items')
      .insert({ business_id: business, ...fields })
      .select('id')
      .single()
    if (error) return explainItemError(error, duplicate)
    // Langsung ke item baru agar satuan beli bisa ditambah.
    back(business, row.id as string)
  }
  const { data: changed, error } = await supabase.from('items').update(fields).eq('business_id', business).eq('id', item).select('id')
  if (error) return explainItemError(error, duplicate)
  if (!changed.length) return noItemAccess
  back(business)
}

export async function addPurchaseUom(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const item = text(data, 'item')
  const uom = text(data, 'uom')
  const factor = parseFactor(text(data, 'factor'))
  const from = text(data, 'from')
  if (!uom) return { ok: false, message: 'Pilih satuan beli.' }
  if (factor === null) return { ok: false, message: 'Isi berapa satuan stok dalam satu satuan beli, angka lebih dari nol. Contoh: 5000.' }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return { ok: false, message: 'Pilih tanggal mulai berlaku.' }
  const { error } = await supabase.from('item_purchase_uoms').insert({ business_id: business, item_id: item, uom_id: uom, factor, valid_from: from })
  if (error)
    return explainItemError(error, 'Satuan ini sudah punya isi yang berlaku mulai tanggal itu. Pilih tanggal lain, atau hapus baris itu dulu.')
  if (data.get('default') === 'on') {
    const result = await supabase.from('items').update({ default_purchase_uom_id: uom }).eq('id', item)
    if (result.error) return explainItemError(result.error)
  }
  back(business, item)
}

export async function deletePurchaseUom(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const { data: removed, error } = await supabase
    .from('item_purchase_uoms')
    .delete()
    .eq('business_id', business)
    .eq('id', text(data, 'row'))
    .select('id')
  if (error) return explainItemError(error)
  if (!removed.length) return noItemAccess
  back(business, text(data, 'item'))
}

export async function setDefaultPurchase(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const item = text(data, 'item')
  const { data: changed, error } = await supabase
    .from('items')
    .update({ default_purchase_uom_id: text(data, 'uom') || null })
    .eq('business_id', business)
    .eq('id', item)
    .select('id')
  if (error) return explainItemError(error)
  if (!changed.length) return noItemAccess
  back(business, item)
}

export async function saveItemOutlets(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const item = text(data, 'item')
  const shown = data.getAll('shown').map(String)
  const wanted = new Set(data.getAll('outlet').map(String))
  for (const active of [true, false]) {
    const outlets = shown.filter(o => wanted.has(o) === active)
    if (!outlets.length) continue
    const { data: changed, error } = await supabase
      .from('item_outlets')
      .update({ active })
      .eq('item_id', item)
      .in('outlet_id', outlets)
      .select('outlet_id')
    if (error) return explainItemError(error)
    if (changed.length !== outlets.length) return noItemAccess
  }
  revalidatePath(base(business))
  return { ok: true, message: 'Outlet tersimpan.' }
}

export type ImportResult = { ok: true; created: number; updated: number; skipped: number } | { ok: false; message: string }

/** Impor sekaligus: semua tersimpan atau tidak ada yang tersimpan (import_items). */
export async function importItems(business: string, payload: ImportPayload): Promise<ImportResult> {
  const { supabase } = await requireUser()
  const { data, error } = await supabase.rpc('import_items', { target_business: business, payload })
  if (error) {
    const explained = explainItemError(
      error,
      'Ada kode item, satuan, atau kategori yang sama dengan data yang sudah ada. Muat ulang halaman lalu coba lagi.',
    )
    return { ok: false, message: explained.message }
  }
  revalidatePath(base(business))
  revalidatePath(`/usaha/${business}/satuan`)
  revalidatePath(`${base(business)}/kategori`)
  const r = data as { created: number; updated: number; skipped: number }
  return { ok: true, ...r }
}

/** Harga awal (tahap I2): diketik per satuan beli atau satuan stok; database menyimpan juga harga per satuan stok. */
export async function setItemPrice(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const item = text(data, 'item')
  const uom = text(data, 'uom')
  const price = parseFactor(text(data, 'price').replace(/^\s*rp\.?\s*/i, ''))
  const from = text(data, 'from')
  if (!uom) return { ok: false, message: 'Pilih satuan harga.' }
  if (price === null) return { ok: false, message: 'Isi harga lebih dari nol, misalnya 250.000.' }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return { ok: false, message: 'Pilih tanggal mulai berlaku.' }
  const { error } = await supabase.rpc('set_item_price', { target_item: item, target_uom: uom, price, starts: from })
  if (error) return explainItemError(error)
  back(business, item)
}
