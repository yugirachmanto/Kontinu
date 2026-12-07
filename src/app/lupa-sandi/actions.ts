'use server'

import { text, type FormState } from '@/lib/form'
import { createClient } from '@/lib/supabase/server'

/**
 * Jawabannya sama untuk email terdaftar maupun tidak, supaya halaman ini
 * tidak bisa dipakai menebak siapa yang punya akun.
 */
export async function requestReset(_: FormState, data: FormData): Promise<FormState> {
  const email = text(data, 'email').toLowerCase()
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) return { ok: false, message: 'Tulis alamat email yang lengkap.' }

  const supabase = await createClient()
  // Tanpa redirectTo: tautan kembali ke Site URL, lalu penerima tautan di layout yang mengurusnya.
  const { error } = await supabase.auth.resetPasswordForEmail(email)
  if (error?.status === 429) return { ok: false, message: 'Terlalu banyak permintaan. Coba lagi beberapa menit lagi.' }
  return {
    ok: true,
    message: 'Bila email itu terdaftar, tautan untuk mengatur sandi baru sudah dikirim. Periksa juga folder spam.',
  }
}
