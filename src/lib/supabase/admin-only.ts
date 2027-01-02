import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Super admin yang bukan anggota usaha mana pun dan tidak punya undangan: tempatnya Admin Kontinu, bukan
 * pilihan usaha atau layar kasir. Bila salah satu pertanyaan gagal, jawabannya tidak (alur biasa).
 */
export async function isAdminOnly(supabase: SupabaseClient, userId: string) {
  const admin = await supabase.rpc('am_i_platform_admin')
  if (admin.data !== true) return false
  const [memberships, invitations] = await Promise.all([
    supabase.from('memberships').select('business_id').eq('user_id', userId).eq('active', true).limit(1),
    supabase.rpc('my_invitations'),
  ])
  return !memberships.error && !invitations.error && memberships.data.length === 0 && (invitations.data ?? []).length === 0
}
