'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { blankCashRowMessage, isDefaultProfile, profileFromForm } from '@/lib/coa'
import { failure, invitationResult, text, type FormState } from '@/lib/form'
import { sendInvitationEmail } from '@/lib/supabase/admin'
import { requireUser } from '@/lib/supabase/server'

export async function createBusiness(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const email = text(data, 'owner_email')
  const blank = blankCashRowMessage(data)
  if (blank) return { ok: false, message: blank }
  const profile = profileFromForm(data)
  const { data: business, error } = await supabase.rpc('create_business', {
    business_name: text(data, 'business_name'),
    outlet_name: text(data, 'outlet_name'),
    outlet_code: text(data, 'outlet_code'),
    outlet_timezone: text(data, 'timezone'),
    owner_email: email,
  })
  if (error) return failure(error)
  // Profil keuangan disimpan sesudah usaha jadi. Bila gagal, usaha tetap ada dengan profil
  // bawaan dan undangan tetap dikirim; pemilik bisa melengkapinya di pengaturan usaha.
  let profileNote = ''
  if (!isDefaultProfile(profile)) {
    const saved = await supabase.rpc('set_business_profile', { target_business: business as string, profile })
    if (saved.error) profileNote = ` Profil keuangan belum tersimpan (${failure(saved.error).message}) dan bisa dilengkapi pemilik nanti.`
  }
  // Mode POS outlet pertama (tahap M1). Outlet baru selalu Mode Lengkap; Mode Sederhana dipasang sesudahnya.
  if (text(data, 'pos_mode') === 'simple') {
    const list = await supabase.rpc('admin_businesses')
    const outlet = ((list.data ?? []) as { id: string; outlet_list?: { id: string }[] }[]).find(b => b.id === business)?.outlet_list?.[0]?.id
    const saved = outlet ? await supabase.rpc('admin_set_pos_mode', { target_outlet: outlet, mode: 'simple' }) : null
    if (!saved || saved.error) profileNote += ' Mode Sederhana belum terpasang; outlet memakai Mode Lengkap dan bisa diganti di Daftar Usaha.'
  }
  const result = invitationResult(await sendInvitationEmail(email))
  return profileNote ? { ok: false, message: result.message + profileNote } : result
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
