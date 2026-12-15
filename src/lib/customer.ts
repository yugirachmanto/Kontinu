/** Aturan identitas pelanggan per usaha. */
export type IdentityMode = 'off' | 'optional' | 'required'

export const identityModes: { value: IdentityMode; label: string; hint: string }[] = [
  { value: 'off', label: 'Tidak Ditanya', hint: 'Kasir tidak melihat isian nama dan nomor HP.' },
  { value: 'optional', label: 'Boleh Dikosongkan', hint: 'Kasir bisa mengisi nama PIC dan nomor HP sebelum Selesaikan.' },
  { value: 'required', label: 'Wajib', hint: 'Bayar tidak bisa diselesaikan sebelum nomor HP diisi, atau 0 bila pelanggan menolak.' },
]

export const PAX_MAX = 999

/** Sama dengan app.normalize_phone di server: hanya angka, 0 atau 8 di depan jadi 62. Null bila tidak sah. */
export function normalizePhone(raw: string): string | null {
  let digits = raw.replace(/[^0-9]/g, '')
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`
  else if (digits.startsWith('8')) digits = `62${digits}`
  return /^62[0-9]{7,13}$/.test(digits) ? digits : null
}

/** Isian identitas di layar Bayar: dicek sebelum penjualan disimpan. */
export function checkIdentity(mode: IdentityMode, name: string, phone: string) {
  const picName = name.trim().slice(0, 60) || null
  const raw = phone.trim()
  if (mode === 'off') return { ok: true as const, pic_name: null, customer_phone: null, identity_refused: false }
  if (raw === '0') return { ok: true as const, pic_name: picName, customer_phone: null, identity_refused: true }
  if (!raw) {
    if (mode === 'required') return { ok: false as const, error: 'Isi nomor HP pelanggan, atau ketik 0 bila pelanggan tidak mau memberi nomor.' }
    return { ok: true as const, pic_name: picName, customer_phone: null, identity_refused: false }
  }
  const normalized = normalizePhone(raw)
  if (!normalized) return { ok: false as const, error: 'Nomor HP tidak sah. Contoh: 0812 3456 7890.' }
  return { ok: true as const, pic_name: picName, customer_phone: normalized, identity_refused: false }
}

/** Jumlah tamu 1–999. */
export const clampPax = (n: number) => Math.min(PAX_MAX, Math.max(1, Math.round(Number.isFinite(n) ? n : 1)))
