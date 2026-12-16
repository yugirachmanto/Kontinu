'use server'

import { revalidatePath } from 'next/cache'
import { failure, text, type FormState } from '@/lib/form'
import { parsePrice } from '@/lib/menu'
import { requireUser } from '@/lib/supabase/server'

const noAccess: FormState = {
  ok: false,
  message: 'Tidak tersimpan. Anda tidak punya izin ubah menu di outlet ini, atau langganan POS tidak aktif.',
}

function explain(error: { code?: string; message: string }): FormState {
  if (error.code === '42501' && /row-level security/.test(error.message)) return noAccess
  return failure(error)
}

/**
 * Simpan harga khusus dan status dijual untuk semua menu di satu outlet.
 * Baris yang sama dengan bawaan (ikut harga dasar, dijual, ikut stall kategori) dihapus agar
 * perubahan harga dasar langsung berlaku di outlet ini. Baris dengan stall khusus menu tetap disimpan.
 */
export async function saveOutletMenu(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const outlet = text(data, 'outlet')

  const wanted = new Map<string, { price: number | null; available: boolean }>()
  for (const item of data.getAll('item').map(String)) {
    const price = parsePrice(text(data, `price:${item}`))
    if (price === undefined || price === 0) {
      return { ok: false, message: `Harga outlet untuk ${text(data, `name:${item}`)} harus angka rupiah lebih dari nol, atau dikosongkan.` }
    }
    wanted.set(item, { price, available: data.get(`sold:${item}`) === 'on' })
  }

  const { data: current, error } = await supabase
    .from('outlet_menu_items')
    .select('menu_item_id, price, available, station_id')
    .eq('outlet_id', outlet)
  if (error) return explain(error)
  const existing = new Map(current.map(row => [row.menu_item_id as string, row]))

  const remove: string[] = []
  const insert: { business_id: string; outlet_id: string; menu_item_id: string; price: number | null; available: boolean }[] = []
  const update: { item: string; price: number | null; available: boolean }[] = []
  for (const [item, next] of wanted) {
    const row = existing.get(item)
    const isDefault = next.price === null && next.available
    if (!row) {
      if (!isDefault) insert.push({ business_id: business, outlet_id: outlet, menu_item_id: item, ...next })
    } else if (isDefault && !row.station_id) {
      remove.push(item)
    } else if (row.price !== next.price || row.available !== next.available) {
      update.push({ item, ...next })
    }
  }

  if (remove.length) {
    const result = await supabase.from('outlet_menu_items').delete().eq('outlet_id', outlet).in('menu_item_id', remove).select('menu_item_id')
    if (result.error) return explain(result.error)
    if (result.data.length !== remove.length) return noAccess
  }
  if (insert.length) {
    const result = await supabase.from('outlet_menu_items').insert(insert)
    if (result.error) return explain(result.error)
  }
  for (const change of update) {
    const result = await supabase
      .from('outlet_menu_items')
      .update({ price: change.price, available: change.available })
      .eq('outlet_id', outlet)
      .eq('menu_item_id', change.item)
      .select('menu_item_id')
    if (result.error) return explain(result.error)
    if (!result.data.length) return noAccess
  }

  revalidatePath(`/usaha/${business}/outlet/${outlet}/menu`)
  const count = remove.length + insert.length + update.length
  return { ok: true, message: count ? `Tersimpan. ${count} menu berubah.` : 'Tidak ada perubahan.' }
}
