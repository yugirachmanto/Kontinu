'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { parsePercent } from '@/lib/bom'
import { failure, text, type FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'

// Izin, langganan, dan aturan BoM ditegakkan database (save_bom_draft, approve_bom); di sini hanya baca isian.

const noAccess: FormState = { ok: false, message: 'Tidak tersimpan. Anda tidak punya izin Kelola Item Master, atau Inventory tidak aktif.' }

function explain(error: { code?: string; message: string }): FormState {
  if (error.code === '42501' && /row-level security|permission denied/.test(error.message)) return noAccess
  return failure(error)
}

/** Kembali ke editor BoM yang sama (menu atau pilihan tambahan). */
function back(data: FormData, open = true): never {
  const business = text(data, 'business')
  const path = text(data, 'path') || `/usaha/${business}/bom`
  revalidatePath(path)
  revalidatePath(`/usaha/${business}/menu`)
  const target = text(data, 'target_param')
  redirect(open && target ? `${path}?${target}=${text(data, 'target')}` : path)
}

export async function saveBomDraft(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  let payload: Record<string, unknown>
  try {
    payload = JSON.parse(text(data, 'payload')) as Record<string, unknown>
  } catch {
    return { ok: false, message: 'Isian BoM tidak terbaca. Muat ulang halaman lalu coba lagi.' }
  }
  const { error } = await supabase.rpc('save_bom_draft', { target_business: text(data, 'business'), payload })
  if (error) return explain(error)
  back(data)
}

export async function discardBomDraft(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('discard_bom_draft', { target_bom: text(data, 'bom') })
  if (error) return explain(error)
  back(data)
}

export async function approveBom(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const from = text(data, 'from')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return { ok: false, message: 'Pilih tanggal mulai berlaku.' }
  const { error } = await supabase.rpc('approve_bom', { target_bom: text(data, 'bom'), starts: from })
  if (error) return explain(error)
  back(data)
}

export async function setIndirectCost(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const bps = parsePercent(text(data, 'percent'))
  if (bps === null) return { ok: false, message: 'Isi persen 0 sampai 100, misalnya 10 atau 12,5.' }
  const { error } = await supabase.rpc('set_indirect_cost', { target_business: text(data, 'business'), bps })
  if (error) return explain(error)
  back(data, false)
}
