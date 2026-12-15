'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { failure, text, type FormState } from '@/lib/form'
import { defaultCutoffMinutes, formatCutoff, handoverPhotoModes, isTimezone, normalizeOutletCode, parseCutoff } from '@/lib/outlet'
import { requireUser } from '@/lib/supabase/server'

// Pemeriksaan di sini hanya untuk pesan yang jelas; izin dan batasan tetap ditegakkan database.
function readDetails(data: FormData) {
  const name = text(data, 'name')
  const timezone = text(data, 'timezone')
  const cutoff = parseCutoff(text(data, 'cutoff') || formatCutoff(defaultCutoffMinutes))
  if (!name) return { error: 'Isi nama outlet.' }
  if (!isTimezone(timezone)) return { error: 'Pilih zona waktu.' }
  if (cutoff === null) return { error: 'Jam ganti hari harus berbentuk JJ:MM, misalnya 00:00.' }
  return { name, timezone, day_cutoff_minutes: cutoff }
}

export async function addOutlet(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const code = normalizeOutletCode(text(data, 'code'))
  if (!code) return { ok: false, message: 'Kode outlet 2–8 huruf atau angka, tanpa spasi.' }
  const details = readDetails(data)
  if ('error' in details) return { ok: false, message: details.error! }

  const { data: created, error } = await supabase
    .from('outlets')
    .insert({ business_id: business, code, ...details })
    .select('id')
    .single()
  if (error?.code === '23505') return { ok: false, message: `Kode ${code} sudah dipakai outlet lain.` }
  if (error) return failure(error)
  revalidatePath(`/usaha/${business}`, 'layout')
  redirect(`/usaha/${business}/outlet/${created.id}`)
}

export async function updateOutlet(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const details = readDetails(data)
  if ('error' in details) return { ok: false, message: details.error! }

  const { data: changed, error } = await supabase
    .from('outlets')
    .update(details)
    .eq('business_id', business)
    .eq('id', text(data, 'outlet'))
    .select('id')
  if (error) return failure(error)
  if (!changed.length) return { ok: false, message: 'Tidak tersimpan. Hanya pemilik dengan langganan aktif yang bisa mengubah outlet.' }
  revalidatePath(`/usaha/${business}`, 'layout')
  return { ok: true, message: 'Perubahan tersimpan.' }
}

export async function setOutletActive(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const active = text(data, 'active') === 'true'
  const { data: changed, error } = await supabase
    .from('outlets')
    .update({ active })
    .eq('business_id', business)
    .eq('id', text(data, 'outlet'))
    .select('id')
  if (error) return failure(error)
  if (!changed.length) return { ok: false, message: 'Tidak tersimpan. Hanya pemilik dengan langganan aktif yang bisa mengubah outlet.' }
  revalidatePath(`/usaha/${business}`, 'layout')
  return { ok: true, message: active ? 'Outlet diaktifkan.' : 'Outlet dinonaktifkan.' }
}

export async function setHandoverPhoto(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const mode = text(data, 'handover_photo')
  if (!handoverPhotoModes.some(m => m.value === mode)) return { ok: false, message: 'Pilih aturan foto serah terima.' }
  const { data: changed, error } = await supabase
    .from('outlets')
    .update({ handover_photo: mode })
    .eq('business_id', business)
    .eq('id', text(data, 'outlet'))
    .select('id')
  if (error) return failure(error)
  if (!changed.length) return { ok: false, message: 'Tidak tersimpan. Hanya pemilik dengan langganan aktif yang bisa mengubah outlet.' }
  revalidatePath(`/usaha/${business}`, 'layout')
  return { ok: true, message: 'Aturan foto tersimpan.' }
}
