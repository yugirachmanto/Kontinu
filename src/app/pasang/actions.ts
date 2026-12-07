'use server'

import { cleanPairCode, pairCodeLength, type PairedDevice } from '@/lib/devices'
import { failure } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'

export type ClaimResult = { ok: true; device: PairedDevice } | { ok: false; message: string }

/** Memasang tablet ini dengan kode dari back office. Token dikembalikan sekali untuk disimpan tablet. */
export async function claimDevice(code: string): Promise<ClaimResult> {
  const clean = cleanPairCode(code)
  if (clean.length !== pairCodeLength) return { ok: false, message: 'Kode terdiri dari 6 huruf dan angka.' }
  const { supabase } = await requireUser()
  const { data, error } = await supabase.rpc('claim_device', { pair_code: clean })
  if (error) return { ok: false, message: failure(error).message }
  return { ok: true, device: data as PairedDevice }
}
