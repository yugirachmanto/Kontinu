/** Shift dan hari bisnis untuk tampilan. Aturannya ditegakkan database. */

export interface ShiftRow {
  id: string
  business_day_id: string
  device_id: string
  number: number
  opened_at: string
  opened_by: string
  opening_cash: number
  closed_at: string | null
  closed_by: string | null
  counted_cash: number | null
  expected_cash: number | null
  /** Dibuka saat kasir offline, terkirim susulan. */
  offline: boolean
  /** Dibuka offline saat shift lain sudah terbuka di outlet; perlu diperiksa. */
  conflict: boolean
}

/** Selisih hitung kas: positif berarti lebih, negatif kurang. Kosong selama shift terbuka. */
export const cashDifference = (s: Pick<ShiftRow, 'counted_cash' | 'expected_cash'>) =>
  s.counted_cash === null || s.expected_cash === null ? null : s.counted_cash - s.expected_cash

/** "2026-12-07" → "7 Desember 2026". Tanggal bisnis tidak punya jam, jadi tanpa zona waktu. */
export function formatBusinessDate(date: string) {
  const [y, m, d] = date.split('-').map(Number)
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y!, m! - 1, d!)),
  )
}
