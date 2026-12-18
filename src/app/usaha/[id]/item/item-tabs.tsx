import { Tabs } from '@/components/tabs'

/** Tab Item Master: daftar item dan kategori beserta akun persediaannya. Impor Excel ada di tombol di samping pencarian. */
export function ItemTabs({ business }: { business: string }) {
  const base = `/usaha/${business}/item`
  return (
    <Tabs
      label="Bagian Item Master"
      tabs={[
        { href: base, label: 'Daftar Item' },
        { href: `${base}/kategori`, label: 'Kategori' },
      ]}
    />
  )
}
