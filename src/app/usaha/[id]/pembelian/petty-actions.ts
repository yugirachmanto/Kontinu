'use server'

import { revalidatePath } from 'next/cache'
import { requireUser } from '@/lib/supabase/server'
import type { PurchaseOutcome } from './actions'

const denied = 'Anda tidak punya izin untuk ini, atau Inventory tidak aktif.'

/** Semua aksi Petty Cash: database yang memeriksa izin, usaha, dan nominal. */
async function call(business: string, name: string, args: Record<string, unknown>): Promise<PurchaseOutcome> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc(name, args)
  if (error) return { ok: false, message: error.code === '42501' && !/[Aa]nda|[Pp]emilik|pengaju/.test(error.message) ? denied : error.message }
  revalidatePath(`/usaha/${business}/pembelian`, 'layout')
  return { ok: true }
}

export async function recordExpense(
  business: string,
  outlet: string,
  header: { date: string; category_id: string; receipt_id: string; amount: number; note: string; photo_path: string | null },
) {
  return call(business, 'record_petty_expense', { target_outlet: outlet, header })
}

export async function decideExpense(business: string, entry: string, approve: boolean, reason: string) {
  return call(business, 'decide_petty_expense', { target_entry: entry, approve, reason })
}

export async function cancelExpense(business: string, entry: string, reason: string) {
  return call(business, 'cancel_petty_expense', { target_entry: entry, reason })
}

export async function requestTopup(business: string, outlet: string) {
  return call(business, 'request_petty_topup', { target_outlet: outlet, note: null })
}

export async function decideTopup(
  business: string,
  topup: string,
  action: 'approve' | 'reject' | 'cancel' | 'void',
  header: { account_id?: string; proof_path?: string; transferred_on?: string; reason?: string },
) {
  return call(business, 'decide_petty_topup', { target_topup: topup, action, header })
}

export async function recordCount(business: string, outlet: string, cash: number, digital: number, photo: string | null, note: string) {
  return call(business, 'record_petty_count', { target_outlet: outlet, cash, digital, photo_path: photo, note })
}

export async function savePettySettings(business: string, outlet: string, float: number, apLimit: number | null, noPhotoLimit: number) {
  return call(business, 'save_petty_settings', { target_outlet: outlet, float_amount: float, ap_limit: apLimit, no_photo_limit: noPhotoLimit })
}

export async function setPettyOpening(business: string, outlet: string, value: number) {
  return call(business, 'set_petty_opening', { target_outlet: outlet, value })
}

export async function savePettyCategory(business: string, category: string | null, name: string, account: string, active: boolean) {
  return call(business, 'save_petty_category', { target_business: business, target_category: category, name, account, active })
}
