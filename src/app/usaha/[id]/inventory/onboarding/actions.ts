'use server'

import { revalidatePath } from 'next/cache'
import type { BomMenu, PriceRow } from '@/lib/cost-import'
import { requireUser } from '@/lib/supabase/server'

export type ImportOutcome = { ok: true; message: string; approved?: boolean } | { ok: false; message: string }

const refresh = (business: string) => {
  for (const path of ['inventory/onboarding', 'item', 'bom']) revalidatePath(`/usaha/${business}/${path}`)
}

// Pesan database untuk kesalahan isi sudah berbahasa Indonesia dan menyebut baris atau menunya.
const explain = (error: { code?: string; message: string }): ImportOutcome => ({
  ok: false,
  message: error.code === '42501' ? 'Tidak tersimpan. Anda tidak punya izin Kelola Item Master, atau Inventory tidak aktif.' : error.message,
})

/** Harga Awal sekaligus: semua tersimpan atau tidak ada (import_prices). */
export async function importPrices(business: string, rows: PriceRow[]): Promise<ImportOutcome> {
  const { supabase } = await requireUser()
  const payload = rows.map(r => ({ code: r.code, uom: r.uom, price: r.price, starts: r.starts }))
  const { data, error } = await supabase.rpc('import_prices', { target_business: business, rows: payload })
  if (error) return explain(error)
  refresh(business)
  return { ok: true, message: `${(data as { saved: number }).saved} harga tersimpan.` }
}

/** BoM sekaligus sebagai draf; bila diminta, langsung disetujui mulai tanggal itu (khusus pemilik atau manager). */
export async function importBoms(business: string, menus: BomMenu[], approveFrom: string | null): Promise<ImportOutcome> {
  const { supabase } = await requireUser()
  const payload = {
    menus: menus.map(m => ({ menu: m.menu, kind: m.kind, lines: m.lines.map(l => ({ item: l.item, menu: l.menu, qty: l.qty })) })),
  }
  const { data, error } = await supabase.rpc('import_boms', { target_business: business, payload })
  if (error) return explain(error)
  const saved = (data as { saved: number }).saved
  if (!approveFrom) {
    refresh(business)
    return { ok: true, message: `${saved} menu masuk sebagai draf. Setujui di layar BoM.` }
  }
  const approved = await supabase.rpc('approve_all_boms', { target_business: business, starts: approveFrom })
  refresh(business)
  if (approved.error) {
    return { ok: true, message: `${saved} menu masuk sebagai draf, tetapi belum disetujui: ${approved.error.message}` }
  }
  const r = approved.data as { approved: number; skipped: { name: string; reason: string }[] }
  const left = r.skipped.length ? ` Belum disetujui: ${r.skipped.map(s => `${s.name} (${s.reason})`).join('; ')}` : ''
  return { ok: true, approved: true, message: `${saved} menu diimpor, ${r.approved} BoM disetujui mulai ${approveFrom}.${left}` }
}
