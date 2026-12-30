import { ChevronLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { Tabs } from '@/components/tabs'
import { asPosMode, posModeHint, posModeName } from '@/lib/pos-mode'
import { outletPermissions, requireAnyPermission } from '@/lib/supabase/access'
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
  const can = await requireAnyPermission(supabase, id, outletPermissions)
  const { data: outlet } = await supabase
    .from('outlets')
    .select('code, name, active, pos_mode')
    .eq('business_id', id)
    .eq('id', outletId)
    .maybeSingle()
  if (!outlet) notFound()

  const base = `/usaha/${id}/outlet/${outletId}`
  // Tahap M1: mode ditetapkan Kontinu; di sini hanya dilihat. Mode Sederhana tidak punya meja.
  const mode = asPosMode(outlet.pos_mode)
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
          <span className="tag">{posModeName[mode]}</span>
        </div>
        <p className="small text-ink-muted">
          {posModeName[mode]} ({posModeHint[mode]}). Mode ditetapkan Kontinu; hubungi Kontinu untuk menggantinya.
        </p>
      </div>
      <Tabs
        label={`Pengaturan Outlet ${outlet.name}`}
        tabs={[
          { href: base, label: 'Umum' },
          ...(can.has('manage_menu') ? [{ href: `${base}/menu`, label: 'Menu' }] : []),
          ...(can.has('manage_menu') ? [{ href: `${base}/stall`, label: 'Stall' }] : []),
          ...(mode === 'full' && can.has('manage_tables') ? [{ href: `${base}/meja`, label: 'Meja' }] : []),
          ...(can.has('manage_charges') ? [{ href: `${base}/pajak`, label: 'Pajak & Service' }] : []),
          ...(can.has('manage_receipt') ? [{ href: `${base}/struk`, label: 'Struk' }] : []),
          ...(can.has('manage_charges') ? [{ href: `${base}/jenis-pesanan`, label: 'Jenis Pesanan' }] : []),
          ...(can.has('manage_devices') ? [{ href: `${base}/perangkat`, label: 'Perangkat' }] : []),
          ...(mode === 'full' && can.has('manage_devices') ? [{ href: `${base}/printer`, label: 'Printer' }] : []),
        ]}
      />
      {children}
    </div>
  )
}
