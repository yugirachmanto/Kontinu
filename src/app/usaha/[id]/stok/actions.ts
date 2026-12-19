'use server'

import { revalidatePath } from 'next/cache'
import { requireUser } from '@/lib/supabase/server'

export type StockOutcome = { ok: true; id?: string } | { ok: false; message: string }

const denied = 'Anda tidak punya izin untuk stok di outlet ini, atau Inventory tidak aktif.'

function refresh(business: string, outlet: string) {
  revalidatePath(`/usaha/${business}/stok/${outlet}`)
  revalidatePath(`/usaha/${business}/stok/${outlet}/opname`)
}

const fail = (error: { code?: string; message: string }): StockOutcome => ({ ok: false, message: error.code === '42501' ? denied : error.message })

export interface StockInLine {
  item_id: string
  qty: number
  /** Kosong: satuan stok. */
  uom_id: string
}

/** Catat stok masuk manual (sampai Purchasing ada); semua baris atau tidak sama sekali. */
export async function recordStockIn(business: string, outlet: string, lines: StockInLine[], note: string): Promise<StockOutcome> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('record_stock_in', {
    target_outlet: outlet,
    lines: lines.map(l => ({ item_id: l.item_id, qty: l.qty, uom_id: l.uom_id || null })),
    note: note.trim() || null,
  })
  if (error) return fail(error)
  refresh(business, outlet)
  return { ok: true }
}

/** Simpan draf opname (membuat bila belum ada). Mengembalikan id opname. */
export async function saveCount(
  business: string,
  outlet: string,
  count: string | null,
  lines: { item_id: string; qty: number }[],
  note: string,
): Promise<StockOutcome> {
  const { supabase } = await requireUser()
  const { data, error } = await supabase.rpc('save_stock_count', {
    target_outlet: outlet,
    target_count: count,
    lines,
    note: note.trim() || null,
  })
  if (error) return fail(error)
  refresh(business, outlet)
  return { ok: true, id: data as string }
}

export type CountStep = 'submit' | 'cancel' | 'approve' | 'reject'

/** Ajukan, batalkan, setujui, atau tolak opname; aturan penyetuju ≠ penghitung ditegakkan database. */
export async function decideCount(business: string, outlet: string, count: string, step: CountStep, reason = ''): Promise<StockOutcome> {
  const { supabase } = await requireUser()
  const call =
    step === 'submit'
      ? supabase.rpc('submit_stock_count', { target_count: count })
      : step === 'cancel'
        ? supabase.rpc('cancel_stock_count', { target_count: count })
        : step === 'approve'
          ? supabase.rpc('approve_stock_count', { target_count: count })
          : supabase.rpc('reject_stock_count', { target_count: count, reason })
  const { error } = await call
  if (error) return fail(error)
  refresh(business, outlet)
  return { ok: true }
}
