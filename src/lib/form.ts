export interface FormState {
  ok: boolean
  message: string
}

export const idle: FormState = { ok: false, message: '' }

export const text = (data: FormData, name: string) => String(data.get(name) ?? '').trim()

/** Pesan buatan kita diteruskan; pesan teknis database tidak ditampilkan. */
export function failure(error: { code?: string; message: string }): FormState {
  const ours = (error.code === 'P0001' || error.code === '42501') && !/permission denied|row-level security/.test(error.message)
  return { ok: false, message: ours ? error.message : 'Gagal disimpan. Periksa isian lalu coba lagi.' }
}

export function invitationResult(sent: 'sent' | 'not-sent' | 'not-configured'): FormState {
  const messages = {
    sent: 'Undangan dibuat. Bila email itu belum punya akun, tautan sudah dikirim; bila sudah, minta ia masuk.',
    'not-sent': 'Undangan dibuat, tetapi email gagal dikirim. Coba undang lagi.',
    'not-configured': 'Undangan dibuat. Email belum dikirim karena SUPABASE_SECRET_KEY belum diisi.',
  }
  return { ok: sent === 'sent', message: messages[sent] }
}
