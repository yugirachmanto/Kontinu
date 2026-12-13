export const timezones = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'] as const
export type Timezone = (typeof timezones)[number]

export const timezoneName: Record<Timezone, string> = {
  'Asia/Jakarta': 'WIB (Jakarta)',
  'Asia/Makassar': 'WITA (Makassar)',
  'Asia/Jayapura': 'WIT (Jayapura)',
}

export const isTimezone = (value: string): value is Timezone => (timezones as readonly string[]).includes(value)

/** Kode outlet: 2–8 huruf besar atau angka, dipakai di nomor struk. */
export function normalizeOutletCode(value: string): string | null {
  const code = value.trim().toUpperCase()
  return /^[A-Z0-9]{2,8}$/.test(code) ? code : null
}

/**
 * Jam ganti hari bawaan outlet baru: 04.00. Settlement lewat tengah malam tetap masuk hari
 * yang sama, jadi shift pagi berikutnya tidak terkunci. Sama dengan bawaan kolom di database.
 */
export const defaultCutoffMinutes = 240

/** "04:30" → 270 menit sejak tengah malam. */
export function parseCutoff(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim())
  return match ? Number(match[1]) * 60 + Number(match[2]) : null
}

export function formatCutoff(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}
