import Link from 'next/link'

export interface PickerOutlet {
  id: string
  code: string
  name: string
  active: boolean
}

/** Outlet dari ?outlet=…, atau outlet pertama yang boleh diakses. */
export const pickOutlet = <T extends PickerOutlet>(outlets: readonly T[], wanted: string | undefined): T | undefined =>
  outlets.find(o => o.id === wanted) ?? outlets[0]

/** Pilihan outlet untuk halaman harian (Penjualan, Shift). Disembunyikan bila hanya ada satu outlet. */
export function OutletPicker({ outlets, current, base }: { outlets: readonly PickerOutlet[]; current: string; base: string }) {
  if (outlets.length < 2) return null
  return (
    <nav aria-label="Pilih outlet" className="flex flex-wrap items-center gap-2">
      <span className="small text-ink-muted">Outlet:</span>
      {outlets.map(o => (
        <Link
          key={o.id}
          href={`${base}?outlet=${o.id}`}
          scroll={false}
          aria-current={o.id === current ? 'true' : undefined}
          title={o.name}
          className={`tag ${o.id === current ? 'tag-ok' : 'hover:border-ink-muted'}`}
        >
          <span className="font-mono">{o.code}</span> {o.name}
          {!o.active && ' · Nonaktif'}
        </Link>
      ))}
    </nav>
  )
}
