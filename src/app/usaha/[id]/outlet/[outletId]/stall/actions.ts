'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { failure, text, type FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'

// Izin, akses outlet, dan langganan ditegakkan database; pesan di sini hanya agar jelas.
const noAccess: FormState = {
  ok: false,
  message: 'Tidak tersimpan. Anda tidak punya izin ubah menu di outlet ini, atau langganan POS tidak aktif.',
}

function explain(error: { code?: string; message: string }, duplicate = ''): FormState {
  if (error.code === '23505' && duplicate) return { ok: false, message: duplicate }
  if (error.code === '42501' && /row-level security/.test(error.message)) return noAccess
  return failure(error)
}

const pathOf = (data: FormData) => `/usaha/${text(data, 'business')}/outlet/${text(data, 'outlet')}/stall`

/** Berhasil: tutup panel dengan kembali ke halaman stall outlet itu. */
function done(data: FormData): never {
  revalidatePath(pathOf(data))
  redirect(pathOf(data))
}

export async function addStation(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama stall.' }
  const outlet = text(data, 'outlet')
  // Stall baru di urutan paling akhir.
  const { data: last } = await supabase
    .from('stations')
    .select('position')
    .eq('outlet_id', outlet)
    .order('position', { ascending: false })
    .limit(1)
    .maybeSingle()
  const { error } = await supabase
    .from('stations')
    .insert({ business_id: text(data, 'business'), outlet_id: outlet, name, position: ((last?.position as number | undefined) ?? 0) + 1 })
  if (error) return explain(error, `Stall "${name}" sudah ada di outlet ini.`)
  done(data)
}

export async function renameStation(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama stall.' }
  const { data: changed, error } = await supabase
    .from('stations')
    .update({ name })
    .eq('outlet_id', text(data, 'outlet'))
    .eq('id', text(data, 'station'))
    .select('id')
  if (error) return explain(error, `Stall "${name}" sudah ada di outlet ini.`)
  if (!changed.length) return noAccess
  done(data)
}

/** Aktifkan atau nonaktifkan. Database menolak bila stall masih dipakai kategori aktif atau tinggal satu. */
export async function setStationActive(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { data: changed, error } = await supabase
    .from('stations')
    .update({ active: text(data, 'active') === 'true' })
    .eq('outlet_id', text(data, 'outlet'))
    .eq('id', text(data, 'station'))
    .select('id')
  if (error) return explain(error)
  if (!changed.length) return noAccess
  done(data)
}

/** Geser satu stall naik atau turun. Stall pertama menerima menu yang belum punya stall. */
export async function moveStation(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const outlet = text(data, 'outlet')
  const { data: list, error } = await supabase.from('stations').select('id').eq('outlet_id', outlet).order('position').order('name')
  if (error) return explain(error)
  const ids = list.map(s => s.id as string)
  const from = ids.indexOf(text(data, 'station'))
  const to = from + (text(data, 'direction') === 'up' ? -1 : 1)
  if (from < 0 || to < 0 || to >= ids.length) done(data)
  ;[ids[from], ids[to]] = [ids[to]!, ids[from]!]
  for (const [index, id] of ids.entries()) {
    const result = await supabase
      .from('stations')
      .update({ position: index + 1 })
      .eq('outlet_id', outlet)
      .eq('id', id)
      .select('id')
    if (result.error) return explain(result.error)
    if (!result.data.length) return noAccess
  }
  done(data)
}

/** Stall bawaan tiap kategori di outlet ini. Kosong: menu kategori itu dicetak di stall pertama. */
export async function saveCategoryStations(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const outlet = text(data, 'outlet')
  const { data: current, error } = await supabase.from('outlet_category_stations').select('category_id, station_id').eq('outlet_id', outlet)
  if (error) return explain(error)
  const have = new Map(current.map(row => [row.category_id as string, row.station_id as string]))

  let changed = 0
  for (const category of data.getAll('category').map(String)) {
    const wanted = text(data, `station:${category}`)
    const existing = have.get(category)
    if ((existing ?? '') === wanted) continue
    const result = !wanted
      ? await supabase.from('outlet_category_stations').delete().eq('outlet_id', outlet).eq('category_id', category).select('category_id')
      : existing
        ? await supabase
            .from('outlet_category_stations')
            .update({ station_id: wanted })
            .eq('outlet_id', outlet)
            .eq('category_id', category)
            .select('category_id')
        : await supabase
            .from('outlet_category_stations')
            .insert({ business_id: business, outlet_id: outlet, category_id: category, station_id: wanted })
            .select('category_id')
    if (result.error) return explain(result.error)
    if (!result.data.length) return noAccess
    changed++
  }
  revalidatePath(pathOf(data))
  return { ok: true, message: changed ? `Tersimpan. ${changed} kategori berubah.` : 'Tidak ada perubahan.' }
}

/** Tombol panah naik dan turun di daftar stall (form tanpa pesan). */
export async function moveStationButton(data: FormData): Promise<void> {
  await moveStation({ ok: true, message: '' }, data)
}
