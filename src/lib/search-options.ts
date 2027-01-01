export interface Searchable {
  label: string
  /** Singkatan utama; bila diketik persis, pilihannya naik ke atas. */
  short?: string
  /** Kata cari tambahan yang tidak ditampilkan. */
  keywords?: string
  /** Selalu ditampilkan apa pun yang dicari, misalnya "Bank Lain". */
  always?: boolean
}

/** Pilihan yang memuat semua kata yang diketik, tanpa membedakan huruf besar dan kecil. */
export function searchOptions<T extends Searchable>(options: T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return options
  const exact = (o: T) => (o.short?.toLowerCase() === words.join(' ') ? 0 : o.always ? 2 : 1)
  return options
    .filter(o => o.always || words.every(word => `${o.label} ${o.keywords ?? ''}`.toLowerCase().includes(word)))
    .sort((a, b) => exact(a) - exact(b))
}
