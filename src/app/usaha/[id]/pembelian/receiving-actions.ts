'use server'

import { revalidatePath } from 'next/cache'
import type { FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'
import type { PurchaseOutcome } from './actions'

const denied = 'Anda tidak punya izin untuk ini, atau Inventory tidak aktif.'
const explain = (error: { code?: string; message: string }) =>
  error.code === '42501' && !/[Aa]nda|[Hh]anya|[Ss]esudah|[Dd]raf|[Ff]oto/.test(error.message) ? denied : error.message

function done(business: string, id?: string): PurchaseOutcome {
  revalidatePath(`/usaha/${business}/pembelian`, 'layout')
  revalidatePath(`/usaha/${business}/stok`, 'layout')
  return { ok: true, id }
}

export interface ReceiptLineInput {
  item_id: string
  uom_id: string
  order_line_id: string | null
  qty: number
  rejected_qty: number
  reject_reason: string
  over_reason: string
  total_price: number | null
  bonus: boolean
}

export interface ReceiptInput {
  outlet: string
  receipt: string | null
  order: string | null
  vendor: string | null
  reason: string
  note: string
  lines: ReceiptLineInput[]
  /** Kosong = hari dicatat. */
  documentDate: string | null
  lateReason: string
  /** "YYYY-MM-DDTHH:MM" waktu outlet; kosong = saat Submit. */
  receivedLocal: string | null
}

/** Simpan draf GR, lalu Submit bila diminta. Id dikembalikan juga saat Submit gagal. */
export async function saveReceipt(business: string, input: ReceiptInput, submit: boolean): Promise<PurchaseOutcome & { id?: string }> {
  const { supabase } = await requireUser()
  const saved = await supabase.rpc('save_goods_receipt', {
    target_outlet: input.outlet,
    target_receipt: input.receipt,
    target_order: input.order,
    target_vendor: input.vendor,
    reason: input.reason.trim() || null,
    note: input.note.trim() || null,
    lines: input.lines,
  })
  if (saved.error) return { ok: false, message: explain(saved.error) }
  const id = saved.data as string
  const dated = await supabase.rpc('set_receipt_date', { target_receipt: id, document_date: input.documentDate, late_reason: input.lateReason.trim() || null })
  if (dated.error) return { ok: false, message: explain(dated.error), id }
  const timed = await supabase.rpc('set_receipt_time', { target_receipt: id, received_local: input.receivedLocal })
  if (timed.error) return { ok: false, message: explain(timed.error), id }
  if (submit) {
    const sent = await supabase.rpc('submit_goods_receipt', { target_receipt: id })
    if (sent.error) return { ok: false, message: explain(sent.error), id }
  }
  return done(business, id)
}

export async function addPhoto(business: string, receipt: string, kind: string, path: string, item: string | null): Promise<PurchaseOutcome> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('add_receipt_photo', { target_receipt: receipt, kind, path, target_item: item })
  return error ? { ok: false, message: explain(error) } : done(business)
}

export async function removePhoto(business: string, photo: string): Promise<PurchaseOutcome> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('remove_receipt_photo', { target_photo: photo })
  return error ? { ok: false, message: explain(error) } : done(business)
}

export async function cancelReceipt(business: string, receipt: string, reason: string): Promise<PurchaseOutcome> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('cancel_goods_receipt', { target_receipt: receipt, reason })
  return error ? { ok: false, message: explain(error) } : done(business)
}

export async function closeOrder(business: string, order: string, reason: string): Promise<PurchaseOutcome> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('close_purchase_order', { target_order: order, reason })
  return error ? { ok: false, message: explain(error) } : done(business)
}

export interface InvoiceInput {
  outlet: string
  vendor: string
  header: {
    number: string
    invoice_date: string
    /** Kosong = dihitung dari tempo vendor. */
    due_date: string | null
    prices_include_tax: boolean
    tax: number
    discount: number
    freight: number
    other_cost: number
    file_path: string
  }
  lines: { receipt_line_id: string; qty: number; price: number }[]
}

/** over: selisih di atas toleransi yang perlu dikonfirmasi pemegang Kelola Purchasing. */
export async function verifyInvoice(
  business: string,
  input: InvoiceInput,
  acceptOver: boolean,
): Promise<{ ok: true; id: string } | { ok: false; message: string; over?: boolean }> {
  const { supabase } = await requireUser()
  const { data, error } = await supabase.rpc('verify_invoice', {
    target_outlet: input.outlet,
    target_vendor: input.vendor,
    header: input.header,
    lines: input.lines,
    accept_over: acceptOver,
  })
  if (error) return { ok: false, message: explain(error), over: error.code === 'P0002' }
  done(business)
  return { ok: true, id: (data as { id: string }).id }
}

export async function decideInvoice(business: string, invoice: string, action: 'approve' | 'cancel', reason = ''): Promise<PurchaseOutcome> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('decide_invoice', { target_invoice: invoice, action, reason })
  return error ? { ok: false, message: explain(error) } : done(business)
}

export async function saveTolerance(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = String(data.get('business'))
  const percent = Number(String(data.get('tolerance') ?? '').replace(',', '.'))
  if (!(percent >= 0 && percent <= 100)) return { ok: false, message: 'Isi persen antara 0 dan 100.' }
  const { error } = await supabase.rpc('save_purchase_tolerance', { target_business: business, tolerance_bps: Math.round(percent * 100) })
  if (error) return { ok: false, message: explain(error) }
  done(business)
  return { ok: true, message: 'Toleransi tersimpan.' }
}
