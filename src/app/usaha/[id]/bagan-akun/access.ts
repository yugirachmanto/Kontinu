import 'server-only'
import { notFound } from 'next/navigation'
import { requireUser } from '@/lib/supabase/server'

/**
 * Bagan Akun terbuka untuk pemilik dan manager; hanya pemilik yang mengubah.
 * Hanya penjaga tampilan: database yang menolak baca dan ubah tanpa hak.
 */
export async function coaAccess(businessId: string) {
  const { supabase, user } = await requireUser()
  const { data } = await supabase.from('memberships').select('role, active').eq('business_id', businessId).eq('user_id', user.id).maybeSingle()
  if (!data?.active || (data.role !== 'owner' && data.role !== 'manager')) notFound()
  return { supabase, editable: data.role === 'owner' }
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
