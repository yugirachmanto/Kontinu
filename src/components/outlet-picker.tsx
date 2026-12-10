export interface PickerOutlet {
  id: string
  code: string
  name: string
  active: boolean
}

/** Outlet pilihan header (id), atau outlet pertama yang boleh diakses bila Semua Outlet / tidak sah. */
export const pickOutlet = <T extends PickerOutlet>(outlets: readonly T[], wanted: string | null | undefined): T | undefined =>
  outlets.find(o => o.id === wanted) ?? outlets[0]

/**
 * Untuk halaman yang hanya bisa satu outlet (Penjualan, Shift, Settlement, Meja): bila di header
 * terpilih Semua Outlet, beri tahu outlet mana yang sedang ditampilkan. Outlet dipilih di header.
 */
export function OutletPicker({ outlets, current, all }: { outlets: readonly PickerOutlet[]; current: string; all: boolean }) {
  const shown = outlets.find(o => o.id === current)
  if (!all || outlets.length < 2 || !shown) return null
  return (
    <p className="small text-ink-muted">
      <span className="hidden md:inline">Halaman ini per outlet. </span>Menampilkan <span className="font-mono">{shown.code}</span> {shown.name}
      <span className="hidden md:inline">; pilih outlet lain di bagian atas</span>.
    </p>
  )
}
