import { Tabs } from '@/components/tabs'

/** Tab Item Master: daftar item, kategori dan akun persediaannya, impor dari Excel. */
export function ItemTabs({ business, canEdit }: { business: string; canEdit: boolean }) {
  const base = `/usaha/${business}/item`
  return (
    <Tabs
      label="Bagian Item Master"
      tabs={[
        { href: base, label: 'Daftar Item' },
        { href: `${base}/kategori`, label: 'Kategori' },
        ...(canEdit ? [{ href: `${base}/impor`, label: 'Impor dari Excel' }] : []),
      ]}
    />
  )
}
