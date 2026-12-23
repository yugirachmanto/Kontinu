'use server'

import { revalidatePath } from 'next/cache'
import { failure, text, type FormState } from '@/lib/form'
import { parsePrice } from '@/lib/menu'
import { outletPriceOn } from '@/lib/prices'
import { requireUser } from '@/lib/supabase/server'
import { formatDate, isFailure, loadPriceChanges, readStart, schedulePrice } from '../../../menu/jadwal'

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
 * Harga khusus tidak menimpa kolom lagi: yang berubah dijadwalkan di tanggal Berlaku Mulai (tahap H1), kosong
 * berarti ikut harga dasar. Status dijual langsung berlaku. Baris yang kembali sama dengan bawaan (dijual, tanpa
 * harga awal, tanpa stall khusus) dihapus. Baris dengan harga awal atau stall khusus menu tetap disimpan.
 */
export async function saveOutletMenu(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const outlet = text(data, 'outlet')
  const when = readStart(data)
  if (isFailure(when)) return when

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
  const schedule = await loadPriceChanges(supabase, business)
  if (!schedule.data) return explain(schedule.error!)

  const remove: string[] = []
  const insert: { business_id: string; outlet_id: string; menu_item_id: string; available: boolean }[] = []
  const update: { item: string; available: boolean }[] = []
  const prices: { item: string; price: number | null }[] = []
  for (const [item, next] of wanted) {
    const row = existing.get(item)
    const before = outletPriceOn(schedule.data, item, outlet, when.today, (row?.price as number | null | undefined) ?? null)
    if (next.price !== before) prices.push({ item, price: next.price })
    if (!row) {
      if (!next.available) insert.push({ business_id: business, outlet_id: outlet, menu_item_id: item, available: false })
    } else if (next.available && !row.station_id && row.price === null) {
      remove.push(item)
    } else if (row.available !== next.available) {
      update.push({ item, available: next.available })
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
      .update({ available: change.available })
      .eq('outlet_id', outlet)
      .eq('menu_item_id', change.item)
      .select('menu_item_id')
    if (result.error) return explain(result.error)
    if (!result.data.length) return noAccess
  }
  let scheduled = 0
  for (const change of prices) {
    const failed = await schedulePrice(supabase, { business, item: change.item, level: 'outlet', outlet, price: change.price, start: when.start })
    if (failed) return { ok: false, message: `${scheduled} harga terjadwal, lalu berhenti. ${failed.message}` }
    scheduled += 1
  }

  revalidatePath(`/usaha/${business}/outlet/${outlet}/menu`)
  revalidatePath(`/usaha/${business}/menu/jadwal`)
  const count = remove.length + insert.length + update.length + scheduled
  const later = when.start > when.today && scheduled > 0
  return {
    ok: true,
    message: count ? `Tersimpan. ${count} menu berubah${later ? `; harga baru berlaku mulai ${formatDate(when.start)}` : ''}.` : 'Tidak ada perubahan.',
  }
}
