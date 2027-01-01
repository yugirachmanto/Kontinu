'use server'

import { revalidatePath } from 'next/cache'
import { requireUser } from '@/lib/supabase/server'
import type { PurchaseOutcome } from './actions'

const denied = 'Anda tidak punya izin untuk ini, atau Inventory tidak aktif.'
const explain = (error: { code?: string; message: string }) => (error.code === '42501' && !/[Aa]nda/.test(error.message) ? denied : error.message)

function done(business: string): PurchaseOutcome {
  revalidatePath(`/usaha/${business}/pembelian`, 'layout')
  return { ok: true }
}

export interface PaymentInput {
  outlet: string
  vendor: string
  header: { paid_on: string; proof_path: string | null; note: string; excess_reason: string }
  sources: { account_id: string | null; petty?: boolean; amount: number }[]
  allocations: { invoice_id: string; amount: number }[]
}

/** duplicate: nominal yang sama sudah dibayar; perlu dikonfirmasi. */
export async function payVendor(business: string, input: PaymentInput, confirm: boolean): Promise<{ ok: true } | { ok: false; message: string; duplicate?: boolean }> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('pay_vendor', {
    target_outlet: input.outlet,
    target_vendor: input.vendor,
    header: input.header,
    sources: input.sources,
    allocations: input.allocations,
    confirm_duplicate: confirm,
  })
  if (error) return { ok: false, message: explain(error), duplicate: error.code === 'P0002' }
  done(business)
  return { ok: true }
}

export async function receiveRefund(
  business: string,
  outlet: string,
  vendor: string,
  header: { received_on: string; account_id: string; amount: number; proof_path: string; note: string },
): Promise<PurchaseOutcome> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('receive_vendor_refund', { target_outlet: outlet, target_vendor: vendor, header })
  return error ? { ok: false, message: explain(error) } : done(business)
}

export async function cancelPayment(business: string, id: string, kind: 'payment' | 'refund', reason: string): Promise<PurchaseOutcome> {
  const { supabase } = await requireUser()
  const { error } =
    kind === 'payment'
      ? await supabase.rpc('cancel_vendor_payment', { target_payment: id, reason })
      : await supabase.rpc('cancel_vendor_refund', { target_refund: id, reason })
  return error ? { ok: false, message: explain(error) } : done(business)
}
