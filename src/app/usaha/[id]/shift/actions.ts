'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { failure, text, type FormState } from '@/lib/form'
import { parsePrice } from '@/lib/menu'
import { myPermissions } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'
import { shiftRecapText } from '@/lib/shift-recap'

const kindOrder = ['cash', 'qris', 'transfer', 'card', 'other', 'channel']

/**
 * Rekap chat satu shift yang sudah ditutup, dari data server. Butuh izin Lihat Penjualan;
 * izin dan outlet juga ditegakkan RLS, jadi data dari usaha lain tidak terbaca.
 */
export async function shiftRecap(businessId: string, shiftId: string): Promise<{ text: string } | { error: string }> {
  const { supabase } = await requireUser()
  const can = await myPermissions(supabase, businessId, ['view_sales'])
  if (!can.has('view_sales')) return { error: 'Rekap shift butuh izin Lihat Penjualan.' }

  const shift = await supabase
    .from('shifts')
    .select('id, outlet_id, business_day_id, number, opened_at, closed_at, closed_by, opened_by, opening_cash, expected_cash, counted_cash')
    .eq('business_id', businessId)
    .eq('id', shiftId)
    .maybeSingle()
  if (shift.error || !shift.data) return { error: 'Shift tidak ditemukan.' }
  const s = shift.data
  if (!s.closed_at) return { error: 'Shift ini masih terbuka. Rekap tersedia setelah ditutup.' }

  const [outlet, day, orders, payments, refunds, voids, person] = await Promise.all([
    supabase.from('outlets').select('name, timezone').eq('id', s.outlet_id).single(),
    supabase.from('business_days').select('business_date').eq('id', s.business_day_id).single(),
    supabase.from('orders').select('id').eq('shift_id', shiftId),
    supabase.from('payments').select('method_name, kind, amount').eq('shift_id', shiftId),
    supabase.from('refunds').select('amount').eq('shift_id', shiftId),
    supabase.from('voids').select('id', { count: 'exact', head: true }).eq('shift_id', shiftId),
    supabase
      .from('profiles')
      .select('full_name')
      .eq('user_id', s.closed_by ?? s.opened_by)
      .maybeSingle(),
  ])
  if (outlet.error || day.error || orders.error || payments.error || refunds.error || voids.error) return { error: 'Rekap tidak bisa dimuat.' }

  const ids = orders.data.map(o => o.id as string)
  const [bills, items] = ids.length
    ? await Promise.all([
        supabase.from('bills').select('discount').in('order_id', ids),
        supabase.from('order_items').select('qty, voided_qty, compliment, unit_price, modifiers_price').in('order_id', ids),
      ])
    : [
        { data: [], error: null },
        { data: [], error: null },
      ]
  if (bills.error || items.error) return { error: 'Rekap tidak bisa dimuat.' }

  const byName = new Map<string, { amount: number; kind: string }>()
  for (const p of payments.data) {
    const row = byName.get(p.method_name as string) ?? { amount: 0, kind: p.kind as string }
    row.amount += Number(p.amount)
    byName.set(p.method_name as string, row)
  }
  const rank = (kind: string) => (kindOrder.includes(kind) ? kindOrder.indexOf(kind) : kindOrder.length)
  const paymentRows = [...byName.entries()]
    .sort(([a, x], [b, y]) => rank(x.kind) - rank(y.kind) || a.localeCompare(b, 'id'))
    .map(([name, row]) => ({ name, amount: row.amount }))

  const text = shiftRecapText({
    outlet: outlet.data.name as string,
    shiftNumber: s.number as number,
    businessDate: day.data.business_date as string,
    openedAt: s.opened_at as string,
    closedAt: s.closed_at as string,
    timeZone: outlet.data.timezone as string,
    cashier: (person.data?.full_name as string | null) ?? '',
    transactions: ids.length,
    voids: voids.count ?? 0,
    portions: items.data.reduce((sum, i) => sum + Number(i.qty) - Number(i.voided_qty), 0),
    payments: paymentRows,
    refunds: refunds.data.reduce((sum, r) => sum + Number(r.amount), 0),
    discount: bills.data.reduce((sum, b) => sum + Number(b.discount), 0),
    compliment: items.data.filter(i => i.compliment).reduce((sum, i) => sum + Number(i.qty) * (Number(i.unit_price) + Number(i.modifiers_price)), 0),
    cash:
      s.counted_cash === null || s.expected_cash === null
        ? null
        : { opening: Number(s.opening_cash), expected: Number(s.expected_cash), counted: Number(s.counted_cash) },
  })
  return { text }
}

/** Koreksi hitungan kas yang salah ketik. Izin, status hari, dan angkanya diperiksa fungsi database. */
export async function correctShiftCash(_: FormState, data: FormData): Promise<FormState> {
  const counted = parsePrice(text(data, 'counted'))
  if (typeof counted !== 'number') return { ok: false, message: 'Isi hasil hitung kas dalam rupiah. Isi 0 bila laci kosong.' }
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('correct_shift_cash', {
    target_shift: text(data, 'shift'),
    new_counted: counted,
    reason: text(data, 'reason'),
  })
  if (error) return failure(error)
  const base = `/usaha/${text(data, 'business')}`
  revalidatePath(`${base}/shift`)
  revalidatePath(`${base}/settlement`)
  redirect(`${base}/shift?outlet=${text(data, 'outlet')}`)
}
