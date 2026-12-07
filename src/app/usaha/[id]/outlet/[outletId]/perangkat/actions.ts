'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { failure, text, type FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'

// Izin, akses outlet, dan langganan ditegakkan database; pesan di sini hanya agar jelas.
const noAccess: FormState = {
  ok: false,
  message: 'Tidak tersimpan. Anda tidak punya izin kelola perangkat di outlet ini, atau langganan POS tidak aktif.',
}

const pathOf = (data: FormData) => `/usaha/${text(data, 'business')}/outlet/${text(data, 'outlet')}/perangkat`

/** Berhasil: tutup panel, atau buka panel kode pasang perangkat itu. */
function done(data: FormData, showCodeOf?: string): never {
  const path = pathOf(data)
  revalidatePath(path)
  redirect(showCodeOf ? `${path}?kode=${showCodeOf}` : path)
}

export async function addDevice(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { data: device, error } = await supabase.rpc('add_device', {
    target_outlet: text(data, 'outlet'),
    device_name: text(data, 'name'),
  })
  if (error) return failure(error)
  done(data, device as string)
}

export async function renewPairCode(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const device = text(data, 'device')
  const { error } = await supabase.rpc('renew_pair_code', { target_device: device })
  if (error) return failure(error)
  done(data, device)
}

export async function renameDevice(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama perangkat.' }
  const { data: changed, error } = await supabase
    .from('devices')
    .update({ name })
    .eq('outlet_id', text(data, 'outlet'))
    .eq('id', text(data, 'device'))
    .select('id')
  if (error) return failure(error)
  if (!changed.length) return noAccess
  done(data)
}

export async function setPrimaryDevice(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('set_primary_device', { target_device: text(data, 'device') })
  if (error) return failure(error)
  done(data)
}

export async function revokeDevice(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('revoke_device', { target_device: text(data, 'device') })
  if (error) return failure(error)
  done(data)
}

/** Hanya perangkat yang belum dipasang; yang sudah dipasang dicabut, bukan dihapus. */
export async function deleteDevice(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { data: removed, error } = await supabase
    .from('devices')
    .delete()
    .eq('outlet_id', text(data, 'outlet'))
    .eq('id', text(data, 'device'))
    .select('id')
  if (error) return failure(error)
  if (!removed.length) return noAccess
  done(data)
}
