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
  if (min === 0) return max === 1 ? 'Opsional, pilih 1' : `Opsional, maks ${max}`
  if (min === max) return `Wajib pilih ${min}`
  return `Wajib pilih ${min}–${max}`
}
