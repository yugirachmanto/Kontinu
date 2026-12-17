'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { failure, text, type FormState } from '@/lib/form'
import { guessRevenueGroup, isRevenueGroup, parsePrice, type RevenueGroup } from '@/lib/menu'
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

// Kategori diatur dari dialog di form menu, tanpa pindah halaman: hasilnya dikembalikan, bukan dialihkan.

export type CategoryResult = { ok: true; id?: string; group?: RevenueGroup } | { ok: false; message: string }

const failed = (state: FormState): CategoryResult => ({ ok: false, message: state.message })
const menuPath = (business: string) => `/usaha/${business}/menu`

export async function createCategory(business: string, rawName: string): Promise<CategoryResult> {
  const { supabase } = await requireUser()
  const name = rawName.trim()
  if (!name) return { ok: false, message: 'Isi nama kategori.' }
  // Kategori baru di urutan paling akhir.
  const { data: last } = await supabase
    .from('menu_categories')
    .select('position')
    .eq('business_id', business)
    .order('position', { ascending: false })
    .limit(1)
    .maybeSingle()
  const { data, error } = await supabase
    .from('menu_categories')
    .insert({
      business_id: business,
      name,
      position: ((last?.position as number | undefined) ?? 0) + 1,
      // Tebakan awal dari nama; bisa diganti di Kelola Kategori.
      revenue_group: guessRevenueGroup(name),
    })
    .select('id, revenue_group')
    .single()
  if (error) return failed(explain(error, `Kategori "${name}" sudah ada.`))
  revalidatePath(menuPath(business))
  return { ok: true, id: data.id as string, group: data.revenue_group as RevenueGroup }
}

async function changeCategory(business: string, category: string, values: { name?: string; active?: boolean; revenue_group?: RevenueGroup }, duplicate = '') {
  const { supabase } = await requireUser()
  const { data: changed, error } = await supabase
    .from('menu_categories')
    .update(values)
    .eq('business_id', business)
    .eq('id', category)
    .select('id')
  if (error) return failed(explain(error, duplicate))
  if (!changed.length) return failed(noAccess)
  revalidatePath(menuPath(business))
  return { ok: true } as const
}

export async function renameCategory(business: string, category: string, rawName: string): Promise<CategoryResult> {
  const name = rawName.trim()
  if (!name) return { ok: false, message: 'Isi nama kategori.' }
  return changeCategory(business, category, { name }, `Kategori "${name}" sudah ada.`)
}

export async function setCategoryActive(business: string, category: string, active: boolean): Promise<CategoryResult> {
  return changeCategory(business, category, { active })
}

/** Kelompok pendapatan untuk jurnal penjualan. Penjualan lama tetap memakai kelompok saat dijual. */
export async function setCategoryGroup(business: string, category: string, group: string): Promise<CategoryResult> {
  if (!isRevenueGroup(group)) return { ok: false, message: 'Pilih Makanan, Minuman, atau Lainnya.' }
  return changeCategory(business, category, { revenue_group: group })
}

/**
 * Stall kategori di satu outlet (tahap K1), dari Kelola Kategori. Kosong berarti ikut stall pertama outlet.
 * Tabel yang sama dengan tab Stall di halaman outlet; database menegakkan izin dan akses outlet.
 */
export async function setCategoryStation(business: string, outlet: string, category: string, station: string): Promise<CategoryResult> {
  const { supabase } = await requireUser()
  const { data: current, error } = await supabase
    .from('outlet_category_stations')
    .select('station_id')
    .eq('outlet_id', outlet)
    .eq('category_id', category)
    .maybeSingle()
  if (error) return failed(explain(error))
  if (((current?.station_id as string | undefined) ?? '') === station) return { ok: true }
  const result = !station
    ? await supabase.from('outlet_category_stations').delete().eq('outlet_id', outlet).eq('category_id', category).select('category_id')
    : current
      ? await supabase
          .from('outlet_category_stations')
          .update({ station_id: station })
          .eq('outlet_id', outlet)
          .eq('category_id', category)
          .select('category_id')
      : await supabase
          .from('outlet_category_stations')
          .insert({ business_id: business, outlet_id: outlet, category_id: category, station_id: station })
          .select('category_id')
  if (result.error) return failed(explain(result.error))
  if (!result.data.length) return failed(noAccess)
  revalidatePath(menuPath(business))
  revalidatePath(`/usaha/${business}/outlet/${outlet}/stall`)
  revalidatePath(`/usaha/${business}/outlet/${outlet}/menu`)
  return { ok: true }
}

/** Hanya kategori kosong yang bisa dihapus (database menolak bila masih ada menunya). */
export async function deleteCategory(business: string, category: string): Promise<CategoryResult> {
  const { supabase } = await requireUser()
  const { data: removed, error } = await supabase
    .from('menu_categories')
    .delete()
    .eq('business_id', business)
    .eq('id', category)
    .select('id')
  if (error) return failed(error.code === '23503' ? { ok: false, message: 'Kategori ini masih punya menu. Pindahkan menunya dulu.' } : explain(error))
  if (!removed.length) return failed(noAccess)
  revalidatePath(menuPath(business))
  return { ok: true }
}

/** Geser satu kategori naik atau turun; urutan ini juga urutan tab kategori di kasir. */
export async function moveCategory(business: string, category: string, direction: -1 | 1): Promise<CategoryResult> {
  const { supabase } = await requireUser()
  const { data: list, error } = await supabase
    .from('menu_categories')
    .select('id')
    .eq('business_id', business)
    .order('position')
    .order('name')
  if (error) return failed(explain(error))
  const ids = list.map(c => c.id as string)
  const from = ids.indexOf(category)
  const to = from + direction
  if (from < 0 || to < 0 || to >= ids.length) return { ok: true }
  ;[ids[from], ids[to]] = [ids[to]!, ids[from]!]
  // Tulis ulang urutan 1..n supaya rapi, termasuk data lama yang semuanya 0.
  for (const [index, id] of ids.entries()) {
    const result = await supabase.from('menu_categories').update({ position: index + 1 }).eq('business_id', business).eq('id', id).select('id')
    if (result.error) return failed(explain(result.error))
    if (!result.data.length) return failed(noAccess)
  }
  revalidatePath(menuPath(business))
  return { ok: true }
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

/**
 * HPP boleh kosong; bila diisi, rupiah 0 sampai Rp100.000.000. undefined: field HPP tidak ada di form
 * (Inventory tidak aktif), HPP tidak disentuh.
 */
function readCost(data: FormData): number | null | undefined | FormState {
  if (!data.has('cost')) return undefined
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

/**
 * Stall khusus menu ini per outlet (Tahap K1). Hanya outlet yang tampil di form (stall_outlet).
 * Kosong: ikut stall kategori. Baris outlet_menu_items yang kembali sama dengan bawaan dihapus.
 */
async function syncStations(supabase: Awaited<ReturnType<typeof requireUser>>['supabase'], business: string, item: string, data: FormData): Promise<{ message: string } | null> {
  const outlets = data.getAll('stall_outlet').map(String)
  if (!outlets.length) return null
  const { data: rows, error } = await supabase
    .from('outlet_menu_items')
    .select('outlet_id, price, available, station_id')
    .eq('menu_item_id', item)
    .in('outlet_id', outlets)
  if (error) return failure(error)
  for (const outlet of outlets) {
    const wanted = text(data, `stall:${outlet}`) || null
    const row = rows.find(r => r.outlet_id === outlet)
    if ((row?.station_id ?? null) === wanted) continue
    const result = !row
      ? await supabase.from('outlet_menu_items').insert({ business_id: business, outlet_id: outlet, menu_item_id: item, station_id: wanted }).select('menu_item_id')
      : !wanted && row.price === null && row.available
        ? await supabase.from('outlet_menu_items').delete().eq('outlet_id', outlet).eq('menu_item_id', item).select('menu_item_id')
        : await supabase.from('outlet_menu_items').update({ station_id: wanted }).eq('outlet_id', outlet).eq('menu_item_id', item).select('menu_item_id')
    if (result.error) return failure(result.error)
    if (!result.data.length) return noAccess
  }
  return null
}

export async function addItem(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama menu.' }
  if (!text(data, 'category')) return { ok: false, message: 'Pilih kategori, atau buat lewat + Tambah Kategori di pilihan Kategori.' }
  const price = readPrice(data)
  if (typeof price !== 'number') return price
  const cost = readCost(data)
  if (cost !== null && cost !== undefined && typeof cost !== 'number') return cost
  const { data: item, error } = await supabase
    .from('menu_items')
    .insert({ business_id: business, category_id: text(data, 'category'), name, price })
    .select('id')
    .single()
  if (error) return explain(error, `Menu "${name}" sudah ada.`)
  const costError = cost === undefined ? null : await saveCost(supabase, business, item.id, cost)
  if (costError) return { ok: false, message: `Menu tersimpan, tetapi HPP belum. ${failure(costError).message}` }
  const groups = await syncGroups(supabase, business, item.id, groupsFrom(data))
  if (groups) return { ok: false, message: `Menu tersimpan, tetapi pilihan tambahan belum terpasang. ${groups.message}` }
  const stations = await syncStations(supabase, business, item.id, data)
  if (stations) return { ok: false, message: `Menu tersimpan, tetapi stall per outlet belum. ${stations.message}` }
  done(data)
}

export async function updateItem(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const item = text(data, 'item')
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama menu.' }
  if (!text(data, 'category')) return { ok: false, message: 'Pilih kategori, atau buat lewat + Tambah Kategori di pilihan Kategori.' }
  const price = readPrice(data)
  if (typeof price !== 'number') return price
  const cost = readCost(data)
  if (cost !== null && cost !== undefined && typeof cost !== 'number') return cost
  const { data: changed, error } = await supabase
    .from('menu_items')
    .update({ name, price, category_id: text(data, 'category') })
    .eq('business_id', business)
    .eq('id', item)
    .select('id')
  if (error) return explain(error, `Menu "${name}" sudah ada.`)
  if (!changed.length) return noAccess
  const costError = cost === undefined ? null : await saveCost(supabase, business, item, cost)
  if (costError) return { ok: false, message: `Menu tersimpan, tetapi HPP belum. ${failure(costError).message}` }
  const groups = await syncGroups(supabase, business, item, groupsFrom(data))
  if (groups) return { ok: false, message: `Menu tersimpan, tetapi pilihan tambahan belum terpasang. ${groups.message}` }
  const stations = await syncStations(supabase, business, item, data)
  if (stations) return { ok: false, message: `Menu tersimpan, tetapi stall per outlet belum. ${stations.message}` }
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
