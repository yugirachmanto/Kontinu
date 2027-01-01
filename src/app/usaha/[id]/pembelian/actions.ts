'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import type { FormState } from '@/lib/form'
import { normalizeWhatsapp, type VendorPayment } from '@/lib/purchasing'
import { requireUser } from '@/lib/supabase/server'

export type PurchaseOutcome = { ok: true; id?: string } | { ok: false; message: string }

const denied = 'Anda tidak punya izin untuk ini, atau Inventory tidak aktif.'
const explain = (error: { code?: string; message: string }) =>
  error.code === '23505' ? 'Nama itu sudah dipakai.' : error.code === '42501' && !/[Aa]nda|[Hh]anya/.test(error.message) ? denied : error.message

const refresh = (business: string) => revalidatePath(`/usaha/${business}/pembelian`, 'layout')

export async function saveVendor(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = String(data.get('business'))
  const id = String(data.get('vendor') ?? '')
  const name = String(data.get('name') ?? '').trim()
  if (!name) return { ok: false, message: 'Isi nama vendor.' }
  const whatsapp = normalizeWhatsapp(String(data.get('whatsapp') ?? ''))
  if (whatsapp === undefined) return { ok: false, message: 'Nomor WhatsApp tidak dikenali. Contoh: 0812 3456 7890.' }
  const method = String(data.get('payment_method')) as VendorPayment
  const term = String(data.get('term_days') ?? '').trim()
  const days = term ? Number(term) : null
  if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= 180)) return { ok: false, message: 'Isi tempo 1 sampai 180 hari, atau kosongkan.' }
  const bankName = String(data.get('bank_name') ?? '').trim() || null
  const bankAccount = String(data.get('bank_account') ?? '').replace(/[\s.-]/g, '') || null
  const bankHolder = String(data.get('bank_holder') ?? '').trim() || null
  if (bankAccount && !/^[0-9]{5,34}$/.test(bankAccount)) return { ok: false, message: 'Nomor rekening hanya angka, 5 sampai 34 digit.' }
  if (method === 'bank' && !(bankName && bankAccount && bankHolder)) return { ok: false, message: 'Isi nama bank, nomor rekening, dan atas nama.' }
  const row = {
    name,
    contact_name: String(data.get('contact_name') ?? '').trim() || null,
    whatsapp,
    payment_method: method,
    term_days: days,
    bank_name: bankName,
    bank_account: bankAccount,
    bank_holder: bankHolder,
    note: String(data.get('note') ?? '').trim() || null,
  }
  const { error } = id
    ? await supabase.from('vendors').update({ ...row, active: data.get('active') === 'on' }).eq('business_id', business).eq('id', id)
    : await supabase.from('vendors').insert({ ...row, business_id: business })
  if (error) return { ok: false, message: explain(error) }
  refresh(business)
  redirect(`/usaha/${business}/pembelian/vendor`)
}

export interface RequestLineInput {
  item_id: string
  uom_id: string
  qty: number
  note: string
}

export async function saveRequest(
  business: string,
  outlet: string,
  request: string | null,
  lines: RequestLineInput[],
  needDate: string,
  note: string,
  submit: boolean,
): Promise<PurchaseOutcome> {
  const { supabase } = await requireUser()
  const { data, error } = await supabase.rpc('save_store_request', {
    target_outlet: outlet,
    target_request: request,
    lines,
    need_date: needDate || null,
    note: note.trim() || null,
    submit,
  })
  if (error) return { ok: false, message: explain(error) }
  refresh(business)
  return { ok: true, id: data as string }
}

export async function decideRequest(business: string, request: string, action: 'approve' | 'reject' | 'cancel' | 'close', reason = ''): Promise<PurchaseOutcome> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('decide_store_request', { target_request: request, action, reason })
  if (error) return { ok: false, message: explain(error) }
  refresh(business)
  return { ok: true }
}

export interface OrderLineInput {
  request_line_id: string
  uom_id: string
  qty: number
  price: number
}

export async function createOrder(
  business: string,
  outlet: string,
  vendor: string,
  lines: OrderLineInput[],
  needDate: string,
  note: string,
  includeTax: boolean,
): Promise<PurchaseOutcome> {
  const { supabase } = await requireUser()
  const { data, error } = await supabase.rpc('create_purchase_order', {
    target_outlet: outlet,
    target_vendor: vendor,
    lines,
    need_date: needDate || null,
    note: note.trim() || null,
    include_tax: includeTax,
  })
  if (error) return { ok: false, message: explain(error) }
  refresh(business)
  return { ok: true, id: data as string }
}

export async function decideOrder(business: string, order: string, action: 'approve' | 'sent' | 'cancel', reason = ''): Promise<PurchaseOutcome> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('decide_purchase_order', { target_order: order, action, reason })
  if (error) return { ok: false, message: explain(error) }
  refresh(business)
  return { ok: true }
}

export async function savePoLimit(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = String(data.get('business'))
  const raw = String(data.get('po_limit') ?? '').replace(/[.\s]/g, '').replace(',', '.')
  const limit = raw ? Number(raw) : null
  if (limit !== null && !(limit > 0)) return { ok: false, message: 'Isi angka lebih dari nol, atau kosongkan.' }
  const { error } = await supabase.rpc('save_purchase_settings', { target_business: business, po_limit: limit })
  if (error) return { ok: false, message: explain(error) }
  refresh(business)
  return { ok: true, message: limit === null ? 'Batas PO dimatikan.' : 'Batas PO tersimpan.' }
}
