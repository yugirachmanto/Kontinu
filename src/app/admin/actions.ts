'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { blankCashRowMessage, isDefaultProfile, profileFromForm } from '@/lib/coa'
import { failure, invitationResult, text, type FormState } from '@/lib/form'
import { sendInvitationEmail } from '@/lib/supabase/admin'
import { requireUser } from '@/lib/supabase/server'

/**
 * Pendaftaran usaha (tahap O1): usaha, outlet pertama dengan Mode POS, produk, profil keuangan, dan
 * undangan pemilik dibuat dalam satu transaksi database (admin_register_business). Email undangan
 * dikirim sesudahnya; bila gagal, usaha tetap ada dan undangan bisa dikirim ulang dari Daftar Usaha.
 */
export async function registerBusiness(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const email = text(data, 'owner_email')
  const blank = blankCashRowMessage(data)
  if (blank) return { ok: false, message: blank }
  const posMode = text(data, 'pos_mode')
  if (posMode !== 'simple' && posMode !== 'full') return { ok: false, message: 'Pilih Mode Sederhana atau Mode Lengkap.' }
  const profile = profileFromForm(data)
  const chosen = data.getAll('product').map(v => String(v))
  const extra = productCodes.filter(code => code !== 'pos' && chosen.includes(code))
  const { error } = await supabase.rpc('admin_register_business', {
    business_name: text(data, 'business_name'),
    outlet_name: text(data, 'outlet_name'),
    outlet_code: text(data, 'outlet_code'),
    outlet_timezone: text(data, 'timezone'),
    owner_email: email,
    outlet_pos_mode: posMode,
    extra_products: extra,
    profile: isDefaultProfile(profile) ? null : profile,
  })
  if (error) return failure(error)
  return invitationResult(await sendInvitationEmail(email))
}

/** Tambah outlet ke usaha yang sudah ada. Hanya super admin; Mode POS ditetapkan saat itu juga. */
export async function addOutletByAdmin(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const posMode = text(data, 'pos_mode')
  if (posMode !== 'simple' && posMode !== 'full') return { ok: false, message: 'Pilih Mode Sederhana atau Mode Lengkap.' }
  const { error } = await supabase.rpc('admin_add_outlet', {
    target_business: text(data, 'business'),
    outlet_name: text(data, 'name'),
    outlet_code: text(data, 'code'),
    outlet_timezone: text(data, 'timezone'),
    outlet_pos_mode: posMode,
  })
  if (error) return failure(error)
  revalidatePath('/admin')
  redirect(businessHref(text(data, 'business')))
}

const productCodes = ['pos', 'purchasing_inventory', 'accounting', 'crm', 'hris']

/** Kembali ke panel usaha yang sama setelah menyimpan. */
const businessHref = (id: string) => (/^[0-9a-f-]{36}$/i.test(id) ? `/admin?usaha=${id}` : '/admin')

/** Tambah atau perpanjang produk satu usaha. Tanggal kosong = tanpa batas waktu. */
export async function addProduct(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const product = text(data, 'product')
  if (!productCodes.includes(product)) return { ok: false, message: 'Pilih produk.' }
  const until = text(data, 'until')
  if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) return { ok: false, message: 'Tanggal berlaku tidak valid.' }
  const { error } = await supabase.rpc('admin_set_product', {
    target_business: text(data, 'business'),
    target_product: product,
    active: true,
    until: until || null,
  })
  if (error) return failure(error)
  revalidatePath('/admin')
  redirect(businessHref(text(data, 'business')))
}

/** Ganti mode POS satu outlet (tahap M1). Database menolak ke Mode Sederhana bila masih ada meja atau pesanan pelayan. */
export async function setPosMode(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const mode = text(data, 'mode')
  if (mode !== 'simple' && mode !== 'full') return { ok: false, message: 'Pilih Mode Sederhana atau Mode Lengkap.' }
  const { error } = await supabase.rpc('admin_set_pos_mode', { target_outlet: text(data, 'outlet'), mode })
  if (error) return failure(error)
  revalidatePath('/admin')
  redirect(businessHref(text(data, 'business')))
}

/** Nonaktifkan produk: berlaku sampai kemarin. Datanya tidak dihapus. */
export async function stopProduct(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { error } = await supabase.rpc('admin_set_product', {
    target_business: text(data, 'business'),
    target_product: text(data, 'product'),
    active: false,
    until: null,
  })
  if (error) return failure(error)
  revalidatePath('/admin')
  redirect(businessHref(text(data, 'business')))
}
