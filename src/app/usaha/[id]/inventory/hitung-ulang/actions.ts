'use server'

import { revalidatePath } from 'next/cache'
import { requireUser } from '@/lib/supabase/server'

export interface RecalcDay {
  date: string
  outlet_id: string
  outlet: string
  lines: number
  changed: number
  still_open: number
  cost_before: number
  cost_after: number
}

export interface RecalcResult {
  applied: boolean
  lines_changed: number
  lines_still_open: number
  cost_before: number
  cost_after: number
  days: RecalcDay[]
  earliest: string
}

export type RecalcOutcome = { ok: true; result: RecalcResult } | { ok: false; message: string }

/** Pratinjau (apply = false) atau terapkan Hitung Ulang HPP; hanya pemilik, ditegakkan database (recalc_cost). */
export async function recalcCost(
  business: string,
  outlet: string | null,
  from: string,
  to: string,
  overwrite: boolean,
  apply: boolean,
): Promise<RecalcOutcome> {
  const { supabase } = await requireUser()
  const { data, error } = await supabase.rpc('recalc_cost', {
    target_business: business,
    target_outlet: outlet,
    from_date: from,
    to_date: to,
    overwrite,
    apply,
  })
  if (error) {
    return { ok: false, message: error.code === '42501' ? 'Hanya pemilik yang bisa Hitung Ulang HPP, dan Inventory harus aktif.' : error.message }
  }
  if (apply) {
    for (const path of ['inventory/onboarding', 'inventory/hitung-ulang', 'settlement', 'laporan']) revalidatePath(`/usaha/${business}/${path}`)
  }
  return { ok: true, result: data as RecalcResult }
}
