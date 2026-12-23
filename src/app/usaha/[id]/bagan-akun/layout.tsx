import type { ReactNode } from 'react'
import { PageTitle } from '@/components/page-title'
import { Tabs } from '@/components/tabs'
import { coaAccess } from './access'

export default async function CoaLayout({ children, params }: { children: ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params
  const { ledger } = await coaAccess(id)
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
          ...(ledger ? [{ href: `${base}/neraca-saldo`, label: 'Neraca Saldo' }] : []),
          ...(ledger ? [{ href: `${base}/draf-jurnal`, label: 'Draf Jurnal' }] : []),
          ...(ledger ? [{ href: `${base}/alokasi-pusat`, label: 'Alokasi Pusat' }] : []),
          ...(ledger ? [{ href: `${base}/tutup-bulan`, label: 'Tutup Bulan' }] : []),
        ]}
      />
      {children}
    </div>
  )
}
