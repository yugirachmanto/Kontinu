'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { failure, text, type FormState } from '@/lib/form'
import { hashPin, newSalt, pinIterations, pinProblem } from '@/lib/pin'
import { requireUser } from '@/lib/supabase/server'

/** PIN tidak pernah disimpan atau dikirim ke database; hanya hasil hash-nya. */
export async function savePin(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const pin = text(data, 'pin')
  const problem = pinProblem(pin)
  if (problem) return { ok: false, message: problem }
  if (text(data, 'confirm') !== pin) return { ok: false, message: 'Ulangi PIN belum sama dengan PIN baru.' }

  const salt = newSalt()
  const { error } = await supabase.rpc('set_my_pin', {
    target_business: business,
    pin_salt: salt,
    pin_hash: await hashPin(pin, salt, pinIterations),
    pin_iterations: pinIterations,
  })
  if (error) return failure(error)
  revalidatePath(`/usaha/${business}/pin`)
  return { ok: true, message: 'PIN tersimpan. Tablet kasir memakainya setelah tersambung ke internet.' }
}

export async function removePin(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const { error } = await supabase.rpc('remove_my_pin', { target_business: business })
  if (error) return failure(error)
  redirect(`/usaha/${business}/pin`)
}
