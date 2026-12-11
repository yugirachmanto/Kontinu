/** Batas atas harga di layar; jauh di atas harga menu wajar, aman untuk bilangan JavaScript. */
export const maxPrice = 999_999_999

const rupiah = new Intl.NumberFormat('id-ID')

/** 12000 → "Rp12.000" */
export const formatRupiah = (value: number) => `Rp${rupiah.format(value)}`

/** 12000 → "12.000", untuk isi awal kolom harga. */
export const formatAmount = (value: number) => rupiah.format(value)

/**
 * Baca harga yang diketik: "12.000", "12000", "Rp 12.000" → 12000.
 * Kosong → null. Koma (desimal) atau huruf lain → undefined (tidak sah).
 */
export function parsePrice(input: string): number | null | undefined {
  const cleaned = input.replace(/^\s*rp\.?\s*/i, '').replace(/[\s.]/g, '')
  if (cleaned === '') return null
  if (!/^\d+$/.test(cleaned)) return undefined
  const value = Number(cleaned)
  return value > maxPrice ? undefined : value
}

/** Aturan grup pilihan tambahan dalam kalimat pendek. */
export function selectionRule(min: number, max: number): string {
  if (min === 0) return max === 1 ? 'Opsional, Pilih 1' : `Opsional, Maks ${max}`
  if (min === max) return `Wajib Pilih ${min}`
  return `Wajib Pilih ${min}–${max}`
}

/** Kelompok pendapatan untuk jurnal penjualan: setiap kategori menu masuk salah satunya. */
export type RevenueGroup = 'food' | 'beverage' | 'other'

export const revenueGroups: { value: RevenueGroup; label: string }[] = [
  { value: 'food', label: 'Makanan' },
  { value: 'beverage', label: 'Minuman' },
  { value: 'other', label: 'Lainnya' },
]

export const revenueGroupLabel = (group: RevenueGroup) => revenueGroups.find(g => g.value === group)?.label ?? 'Makanan'

export const isRevenueGroup = (value: unknown): value is RevenueGroup => revenueGroups.some(g => g.value === value)

/** Tebakan awal dari nama kategori baru; pengguna tetap bisa menggantinya. Hanya kata utuh, supaya "Steak" tidak terbaca "tea". */
export function guessRevenueGroup(name: string): RevenueGroup {
  return /\b(minum\w*|drinks?|beverages?|kopi|coffee|teh|tea|jus|juices?)\b/i.test(name) ? 'beverage' : 'food'
}
