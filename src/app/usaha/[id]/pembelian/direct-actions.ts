'use server'

import { revalidatePath } from 'next/cache'
import { requireUser } from '@/lib/supabase/server'
import type { PurchaseOutcome } from './actions'

const denied = 'Anda tidak punya izin untuk ini, atau Inventory tidak aktif.'
const explain = (error: { code?: string; message: string }) =>
  error.code === '42501' && !/[Aa]nda|[Hh]anya|[Pp]erlu izin/.test(error.message) ? denied : error.message

function done(business: string): PurchaseOutcome {
  revalidatePath(`/usaha/${business}/pembelian`, 'layout')
  revalidatePath(`/usaha/${business}/stok`, 'layout')
  return { ok: true }
}

export interface DirectInput {
  outlet: string
  header: {
    vendor_id: string
    reason: string
    photo_path: string
    invoice_number: string
    paid: boolean
    source: 'petty' | 'bank' | null
    account_id: string | null
    proof_path: string | null
  }
  lines: { item_id: string; uom_id: string; qty: number; total_price: number }[]
}

/** duplicate: nominal yang sama sudah dibayar ke vendor itu; perlu dikonfirmasi. */
export async function saveDirectPurchase(
  business: string,
  input: DirectInput,
  confirm: boolean,
): Promise<{ ok: true } | { ok: false; message: string; duplicate?: boolean }> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('direct_purchase', {
    target_outlet: input.outlet,
    header: input.header,
    lines: input.lines,
    confirm_duplicate: confirm,
  })
  if (error) return { ok: false, message: explain(error), duplicate: error.code === 'P0002' }
  done(business)
  return { ok: true }
}

export async function decideDirectPurchase(business: string, purchase: string, approve: boolean, reason: string): Promise<PurchaseOutcome> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('decide_direct_purchase', { target_purchase: purchase, approve, reason })
  return error ? { ok: false, message: explain(error) } : done(business)
}

export async function reviewDirectPurchase(business: string, purchase: string): Promise<PurchaseOutcome> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('review_direct_purchase', { target_purchase: purchase })
  return error ? { ok: false, message: explain(error) } : done(business)
}

export async function saveDirectLimits(business: string, perPurchase: number | null, perDay: number | null): Promise<PurchaseOutcome> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('save_direct_limits', { target_business: business, per_purchase: perPurchase, per_day: perDay })
  return error ? { ok: false, message: explain(error) } : done(business)
}
