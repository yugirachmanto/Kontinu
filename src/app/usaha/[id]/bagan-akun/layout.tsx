import type { ReactNode } from 'react'
import { PageTitle } from '@/components/page-title'
import { Tabs } from '@/components/tabs'
import { coaAccess } from './access'

export default async function CoaLayout({ children, params }: { children: ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params
  const { editable } = await coaAccess(id)
  const base = `/usaha/${id}/bagan-akun`
  return (
    <div className="space-y-6">
      <div>
        <PageTitle title="Bagan Akun">
          Daftar akun usaha untuk pembukuan. Satu bagan untuk semua outlet; outlet dicatat di setiap baris jurnal.
        </PageTitle>
      </div>
      <Tabs
        label="Bagan Akun"
        tabs={[
          { href: base, label: 'Akun' },
          { href: `${base}/peran`, label: 'Peran Akun' },
          { href: `${base}/metode-bayar`, label: 'Metode Bayar' },
          ...(editable ? [{ href: `${base}/neraca-saldo`, label: 'Neraca Saldo' }] : []),
          ...(editable ? [{ href: `${base}/draf-jurnal`, label: 'Draf Jurnal' }] : []),
        ]}
      />
      {children}
    </div>
  )
}
