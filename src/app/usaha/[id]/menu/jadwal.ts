import type { requireUser } from '@/lib/supabase/server'
import { todayIn } from '@/lib/dashboard'
import { failure, text, type FormState } from '@/lib/form'
import type { PriceChange, PriceLevel } from '@/lib/prices'

type Supabase = Awaited<ReturnType<typeof requireUser>>['supabase']

export const priceTimezone = 'Asia/Jakarta'

/** Semua jadwal harga satu usaha. Jumlahnya kecil: satu baris per perubahan harga. */
export async function loadPriceChanges(
  supabase: Supabase,
  business: string,
): Promise<{ data: PriceChange[] | null; error: { code?: string; message: string } | null }> {
  const { data, error } = await supabase
    .from('menu_price_changes')
    .select('menu_item_id, level, outlet_id, channel_id, price, valid_from')
    .eq('business_id', business)
  return { data: error ? null : (data as PriceChange[]), error }
}

/** Tanggal mulai berlaku dari form ("start"); kosong berarti hari ini. */
export function readStart(data: FormData): { start: string; today: string } | FormState {
  const today = todayIn(priceTimezone)
  const start = text(data, 'start') || today
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || Number.isNaN(Date.parse(`${start}T00:00:00Z`))) {
    return { ok: false, message: 'Isi tanggal mulai berlaku yang benar.' }
  }
  if (start < today) return { ok: false, message: 'Tanggal mulai berlaku tidak boleh sebelum hari ini.' }
  return { start, today }
}

export const isFailure = (value: unknown): value is FormState => typeof value === 'object' && value !== null && 'ok' in value

/** Jadwalkan satu harga lewat set_menu_price; mengembalikan pesan gagal, atau null bila berhasil. */
export async function schedulePrice(
  supabase: Supabase,
  args: { business: string; item: string; level: PriceLevel; outlet?: string; channel?: string; price: number | null; start: string },
): Promise<FormState | null> {
  const { error } = await supabase.rpc('set_menu_price', {
    target_business: args.business,
    target_item: args.item,
    price_level: args.level,
    target_outlet: args.outlet ?? null,
    target_channel: args.channel ?? null,
    new_price: args.price,
    start_date: args.start,
  })
  return error ? failure(error) : null
}

/** "2026-12-24" → "24-12-2026". */
export const formatDate = (iso: string) => iso.split('-').reverse().join('-')
