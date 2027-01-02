import 'server-only'
import { createClient } from '@supabase/supabase-js'
import type { InvitationOutcome } from '@/lib/form'
import { publicEnv } from './env'

/** Klien berkunci rahasia, hanya untuk fungsi yang memang khusus server (baca invoice). Null bila belum diisi. */
export function serverAdminClient() {
  const secret = process.env.SUPABASE_SECRET_KEY
  return secret ? createClient(publicEnv().url, secret, { auth: { persistSession: false, autoRefreshToken: false } }) : null
}

/**
 * Kirim email undangan lewat kunci rahasia: tidak pernah
 * membuat atau mengembalikan tautan masuk, dan akun yang sudah ada tidak disentuh.
 * Panggil hanya sesudah database menerima undangannya.
 */
export async function sendInvitationEmail(email: string): Promise<InvitationOutcome> {
  const secret = process.env.SUPABASE_SECRET_KEY
  if (!secret) return 'not-configured'
  const admin = createClient(publicEnv().url, secret, { auth: { persistSession: false, autoRefreshToken: false } })
  const { error } = await admin.auth.admin.inviteUserByEmail(email.trim().toLowerCase())
  if (!error) return 'sent'
  // Akun sudah ada: tidak ada email yang dikirim; orangnya cukup masuk, undangan muncul di beranda.
  if (error.code === 'email_exists') return 'existing'
  if (error.code === 'over_email_send_rate_limit' || error.status === 429) return 'rate-limited'
  return 'not-sent'
}
