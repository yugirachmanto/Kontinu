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

export const invitationOutcomes = ['sent', 'existing', 'rate-limited', 'not-sent', 'not-configured'] as const
export type InvitationOutcome = (typeof invitationOutcomes)[number]

/** Hasil kirim email undangan, dengan kata yang jujur: "terkirim" hanya bila email benar-benar dikirim. */
export function invitationResult(outcome: InvitationOutcome): FormState {
  const messages: Record<InvitationOutcome, string> = {
    sent: 'Undangan dibuat dan email undangan sudah dikirim. Minta ia memeriksa kotak masuk, juga folder spam.',
    existing:
      'Undangan dibuat. Email ini sudah punya akun Kontinu, jadi tidak ada email yang dikirim. Minta ia masuk; undangannya muncul di beranda.',
    'rate-limited':
      'Undangan dibuat, tetapi email belum terkirim karena batas pengiriman email sedang penuh. Batalkan undangan ini lalu undang lagi sekitar satu jam lagi.',
    'not-sent': 'Undangan dibuat, tetapi email gagal dikirim. Batalkan undangan ini lalu undang lagi.',
    'not-configured': 'Undangan dibuat. Email belum dikirim karena SUPABASE_SECRET_KEY belum diisi.',
  }
  return { ok: outcome === 'sent' || outcome === 'existing', message: messages[outcome] }
}
