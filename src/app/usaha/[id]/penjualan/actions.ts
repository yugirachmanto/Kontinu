'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { failure, text, type FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'

/**
 * Void dari back office dengan izin Void Penjualan sendiri. Server menghitung ulang semuanya dan
 * menolak bila pengembalian di layar berbeda. Tunai di sini tidak keluar dari laci shift mana pun.
 */
export async function voidBill(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  if (!text(data, 'request')) return { ok: false, message: 'Pilih item dan alasan void.' }
  let request: Record<string, unknown>
  try {
    request = JSON.parse(text(data, 'request')) as Record<string, unknown>
  } catch {
    return { ok: false, message: 'Data void tidak sah. Muat ulang halaman.' }
  }
  if (!request || typeof request !== 'object' || Array.isArray(request)) return { ok: false, message: 'Data void tidak sah. Muat ulang halaman.' }
  const { error } = await supabase.rpc('void_sale_office', { request: { ...request, approval: { by: 'own' } } })
  if (error) return failure(error)
  const back = text(data, 'back')
  const path = `/usaha/${text(data, 'business')}/penjualan`
  revalidatePath(path)
  redirect(back.startsWith(`${path}?`) ? back : path)
}
