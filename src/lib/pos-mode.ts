/**
 * Mode POS per outlet (tahap M1, keputusan 16 Desember nomor 1). Ditetapkan super admin Kontinu;
 * pengguna usaha hanya melihat. Mode Sederhana: HP, bayar di depan saja, tanpa meja, HP pelayan,
 * pisah bill, dan tagihan sementara. Mode Lengkap: tablet, semua fitur.
 */
export type PosMode = 'simple' | 'full'

export const posModes: PosMode[] = ['full', 'simple']

export const posModeName: Record<PosMode, string> = {
  simple: 'Mode Sederhana',
  full: 'Mode Lengkap',
}

export const posModeHint: Record<PosMode, string> = {
  simple: 'HP, bayar di depan saja',
  full: 'Tablet, dengan meja dan HP pelayan',
}

/** Nilai dari database; selain 'simple' dianggap Mode Lengkap (outlet lama, data cache lama). */
export const asPosMode = (value: unknown): PosMode => (value === 'simple' ? 'simple' : 'full')
