/** Bantuan layar kasir. Aturannya ditegakkan database. */

/** Pesan dari fungsi database (raise exception) aman ditampilkan; galat lain diganti kalimat umum. */
export function cashierError(error: { code?: string; message: string } | null | undefined): string {
  if (!error) return ''
  if (error.code === 'P0001') return error.message
  return 'Tidak tersambung ke server atau terjadi kesalahan. Coba lagi.'
}

export type DifferenceKind = 'exact' | 'over' | 'short'

/** Selisih hitung kas dalam kata: pas, lebih, atau kurang. */
export function differenceKind(difference: number): DifferenceKind {
  return difference === 0 ? 'exact' : difference > 0 ? 'over' : 'short'
}

export const differenceName: Record<DifferenceKind, string> = { exact: 'Pas', over: 'Lebih', short: 'Kurang' }

/** Jeda minimum antara dua pengambilan ulang data kasir saat aplikasi kembali ke layar depan. */
export const REFRESH_GAP_MS = 30_000

/**
 * Ambil ulang data kasir (hari bisnis, izin) saat aplikasi kembali ke layar depan? Tidak bila
 * pengambilan sebelumnya masih berjalan atau baru saja selesai.
 */
export function shouldRefresh(lastAt: number, now: number, busy: boolean, gap = REFRESH_GAP_MS): boolean {
  return !busy && now - lastAt >= gap
}
