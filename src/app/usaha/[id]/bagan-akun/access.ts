import 'server-only'
import { notFound } from 'next/navigation'
import { requireUser } from '@/lib/supabase/server'

/**
 * Bagan Akun terbuka untuk pemilik dan manager; hanya pemilik yang mengubah akun. Neraca Saldo, Draf Jurnal, dan Tutup Bulan
 * terbuka untuk pemilik dan yang berizin Kelola Accounting (ledger).
 * Hanya penjaga tampilan: database yang menolak baca dan ubah tanpa hak.
 */
export async function coaAccess(businessId: string) {
  const { supabase, user } = await requireUser()
  const { data } = await supabase.from('memberships').select('role, active').eq('business_id', businessId).eq('user_id', user.id).maybeSingle()
  if (!data?.active || (data.role !== 'owner' && data.role !== 'manager')) notFound()
  const can = await supabase.rpc('can_i', { target_business: businessId, target_permission: 'manage_accounting' })
  return { supabase, editable: data.role === 'owner', ledger: can.data === true }
}

export interface Account {
  id: string
  code: string
  name: string
  parent_id: string | null
  account_type: string
  is_header: boolean
  is_contra: boolean
  active: boolean
  cash_kind: string | null
  sales_channel_id: string | null
  level: number
}

export const accountColumns = 'id, code, name, parent_id, account_type, is_header, is_contra, active, cash_kind, sales_channel_id, level'
