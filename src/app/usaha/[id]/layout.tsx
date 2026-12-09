import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { AppShell, type NavGroup } from '@/components/app-shell'
import { approvalPermissions } from '@/lib/pin'
import { requireUser } from '@/lib/supabase/server'
import { signOut } from '../../masuk/actions'

/** Kerangka back office: sidebar bergrup yang bisa diciutkan, header lengket. */
export default async function BusinessLayout({ children, params }: { children: ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, user } = await requireUser()
  const [business, me, canSettle, canSell, canShift, canSeat, ...approve] = await Promise.all([
    supabase.from('businesses').select('id, name').eq('id', id).maybeSingle(),
    supabase.from('memberships').select('role, active').eq('business_id', id).eq('user_id', user.id).maybeSingle(),
    supabase.rpc('can_i', { target_business: id, target_permission: 'close_day' }),
    supabase.rpc('can_i', { target_business: id, target_permission: 'take_payment' }),
    supabase.rpc('can_i', { target_business: id, target_permission: 'run_shift' }),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_seating' }),
    ...approvalPermissions.map(p => supabase.rpc('can_i', { target_business: id, target_permission: p })),
  ])
  const canApprove = approve.some(r => r.data === true)
  if (!business.data) notFound()
  // Hanya untuk menyusun menu; izin tetap diperiksa database.
  const isOwner = me.data?.role === 'owner' && me.data.active
  const isManager = isOwner || (me.data?.role === 'manager' && me.data.active)

  const base = `/usaha/${id}`
  const groups: NavGroup[] = [
    { label: 'Utama', items: [{ href: base, label: 'Ringkasan', icon: 'dashboard' }] },
    {
      label: 'Operasional',
      items: [
        ...(canSell.data === true || canShift.data === true ? [{ href: '/kasir', label: 'Buka Kasir', icon: 'cashier' as const }] : []),
        ...(canSeat.data === true ? [{ href: `${base}/meja`, label: 'Meja', icon: 'seating' as const }] : []),
        { href: `${base}/penjualan`, label: 'Penjualan', icon: 'sales' },
        { href: `${base}/shift`, label: 'Shift', icon: 'shift' },
        ...(canSettle.data === true ? [{ href: `${base}/settlement`, label: 'Settlement', icon: 'settlement' as const }] : []),
      ],
    },
    {
      label: 'Menu',
      items: [
        { href: `${base}/menu`, label: 'Daftar Menu', icon: 'menu' },
        { href: `${base}/menu/pilihan`, label: 'Pilihan Tambahan', icon: 'modifier' },
        { href: `${base}/menu/kanal`, label: 'Kanal Online', icon: 'channel', match: { prefix: `${base}/menu/kanal` } },
      ],
    },
    {
      label: 'Pengaturan',
      items: [
        // Pengaturan per outlet (meja, dan berikutnya) ada di dalam halaman outlet, bukan menu sendiri.
        { href: `${base}/outlet`, label: 'Outlet', icon: 'outlet', match: { prefix: `${base}/outlet` } },
        { href: `${base}/metode-bayar`, label: 'Metode Bayar', icon: 'payment' },
        { href: `${base}/compliment`, label: 'Jenis Compliment', icon: 'compliment' },
        // Database hanya memperlihatkan daftar anggota kepada pemilik dan manager.
        ...(isManager ? [{ href: `${base}/anggota`, label: 'Anggota', icon: 'member' as const }] : []),
        ...(isOwner ? [{ href: `${base}/izin`, label: 'Izin', icon: 'permission' as const }] : []),
        ...(canApprove ? [{ href: `${base}/pin`, label: 'PIN Persetujuan', icon: 'pin' as const }] : []),
      ],
    },
  ]

  return (
    <AppShell businessName={business.data.name} email={user.email ?? ''} groups={groups} signOut={signOut}>
      {children}
    </AppShell>
  )
}
