import { ChevronLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { Tabs } from '@/components/tabs'
import { requireUser } from '@/lib/supabase/server'

/**
 * Pusat pengaturan satu outlet. Semua pengaturan yang berlaku per outlet
 * (menu, meja, lalu perangkat, pajak dan service, dan seterusnya) menjadi tab di sini.
 */
export default async function OutletLayout({
  children,
  params,
}: {
  children: ReactNode
  params: Promise<{ id: string; outletId: string }>
}) {
  const { id, outletId } = await params
  const { supabase } = await requireUser()
  const { data: outlet } = await supabase
    .from('outlets')
    .select('code, name, active')
    .eq('business_id', id)
    .eq('id', outletId)
    .maybeSingle()
  if (!outlet) notFound()

  const base = `/usaha/${id}/outlet/${outletId}`
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Link href={`/usaha/${id}/outlet`} className="small inline-flex items-center gap-1 text-ink-muted hover:text-ink">
          <ChevronLeft className="size-4" />
          Semua Outlet
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="title">{outlet.name}</h1>
          <span className="tag font-mono">{outlet.code}</span>
          <span className={outlet.active ? 'tag tag-ok' : 'tag'}>{outlet.active ? 'Aktif' : 'Nonaktif'}</span>
        </div>
      </div>
      <Tabs
        label={`Pengaturan Outlet ${outlet.name}`}
        tabs={[
          { href: base, label: 'Umum' },
          { href: `${base}/menu`, label: 'Menu' },
          { href: `${base}/meja`, label: 'Meja' },
          { href: `${base}/pajak`, label: 'Pajak & Service' },
          { href: `${base}/jenis-pesanan`, label: 'Jenis Pesanan' },
          { href: `${base}/perangkat`, label: 'Perangkat' },
          { href: `${base}/shift`, label: 'Shift' },
          { href: `${base}/penjualan`, label: 'Penjualan' },
        ]}
      />
      {children}
    </div>
  )
}
