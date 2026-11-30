import 'server-only'
import { createClient } from '@supabase/supabase-js'
import { publicEnv } from './env'

/**
 * Kirim email undangan. Satu-satunya pemakaian kunci rahasia: tidak pernah
 * membuat atau mengembalikan tautan masuk, dan akun yang sudah ada tidak disentuh.
 * Panggil hanya sesudah database menerima undangannya.
 */
export async function sendInvitationEmail(email: string): Promise<'sent' | 'not-sent' | 'not-configured'> {
  const secret = process.env.SUPABASE_SECRET_KEY
  if (!secret) return 'not-configured'
  const admin = createClient(publicEnv().url, secret, { auth: { persistSession: false, autoRefreshToken: false } })
  const { error } = await admin.auth.admin.inviteUserByEmail(email.trim().toLowerCase())
  if (!error) return 'sent'
  // Akun sudah ada: orangnya cukup masuk, undangan muncul di beranda.
  return error.code === 'email_exists' ? 'sent' : 'not-sent'
}
