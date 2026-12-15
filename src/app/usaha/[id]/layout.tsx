import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { AppShell, type MobileNav, type NavGroup } from '@/components/app-shell'
import { AppSplash } from '@/components/app-splash'
import { OutletSwitch } from '@/components/outlet-switch'
import { validChoice } from '@/lib/outlet-choice'
import { approvalPermissions } from '@/lib/pin'
import type { Role } from '@/lib/roles'
import { myPermissions, outletPermissions } from '@/lib/supabase/access'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'
import { signOut } from '../../masuk/actions'

/** Kerangka back office: sidebar bergrup yang bisa diciutkan, header lengket. */
export default async function BusinessLayout({ children, params }: { children: ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, user } = await requireUser()
  const [business, outlets, online, chosen, me, can, ...approve] = await Promise.all([
    supabase.from('businesses').select('id, name').eq('id', id).maybeSingle(),
    // Hanya outlet yang boleh diakses pengguna ini (aturan database).
    supabase.from('outlets').select('id, code, name, active').eq('business_id', id).order('active', { ascending: false }).order('code'),
    // Kanal Online hanya relevan bila jenis pesanan Online aktif di salah satu outlet.
    supabase.from('order_type_settings').select('outlet_id').eq('business_id', id).eq('order_type', 'online').eq('enabled', true).limit(1),
    chosenOutlet(id),
    supabase.from('memberships').select('role, active').eq('business_id', id).eq('user_id', user.id).maybeSingle(),
    myPermissions(supabase, id, ['close_day', 'take_payment', 'run_shift', 'manage_seating', 'take_order', 'view_sales', 'view_revenue', ...outletPermissions]),
    ...approvalPermissions.map(p => supabase.rpc('can_i', { target_business: id, target_permission: p })),
  ])
  const canApprove = approve.some(r => r.data === true)
  if (!business.data) notFound()
  // Hanya untuk menyusun menu; izin tetap diperiksa database.
  const isOwner = me.data?.role === 'owner' && me.data.active
  const isManager = isOwner || (me.data?.role === 'manager' && me.data.active)

  const base = `/usaha/${id}`
  const allGroups: NavGroup[] = [
    {
      label: 'Utama',
      items: [
        { href: base, label: 'Ringkasan', icon: 'dashboard', short: 'Beranda' },
        ...(can.has('view_revenue')
          ? [{ href: `${base}/laporan/harian`, label: 'Laporan', icon: 'report' as const, match: { prefix: `${base}/laporan` } }]
          : []),
      ],
    },
    {
      label: 'Operasional',
      items: [
        ...(can.has('take_payment') || can.has('run_shift') ? [{ href: '/kasir', label: 'POS', icon: 'cashier' as const }] : []),
        ...(can.has('manage_seating') ? [{ href: `${base}/meja`, label: 'Meja', icon: 'seating' as const }] : []),
        ...(can.has('take_order') ? [{ href: `${base}/pesanan`, label: 'Pesanan dari HP', icon: 'order' as const, short: 'Pesanan' }] : []),
        ...(can.has('view_sales')
          ? [
              {
                href: `${base}/penjualan`,
                label: 'Penjualan',
                icon: 'sales' as const,
              },
            ]
          : []),
        ...(can.has('run_shift') || can.has('close_day') ? [{ href: `${base}/shift`, label: 'Shift', icon: 'shift' as const }] : []),
        ...(can.has('close_day')
          ? [
              {
                href: `${base}/settlement`,
                label: 'Settlement',
                icon: 'settlement' as const,
              },
            ]
          : []),
      ],
    },
    {
      label: 'Menu',
      // Kasir dan pelayan hanya melihat menu yang boleh mereka ubah.
      items: can.has('manage_menu')
        ? [
            { href: `${base}/menu`, label: 'Daftar Menu', icon: 'menu', short: 'Menu' },
            {
              href: `${base}/menu/pilihan`,
              label: 'Pilihan Tambahan',
              icon: 'modifier',
            },
            ...((online.data?.length ?? 0) > 0
              ? [
                  {
                    href: `${base}/menu/kanal`,
                    label: 'Kanal Online',
                    icon: 'channel' as const,
                    match: { prefix: `${base}/menu/kanal` },
                  },
                ]
              : []),
          ]
        : [],
    },
    {
      label: 'Pengaturan',
      items: [
        // Pengaturan per outlet (meja, dan berikutnya) ada di dalam halaman outlet, bukan menu sendiri.
        ...(outletPermissions.some(p => can.has(p))
          ? [
              {
                href: `${base}/outlet`,
                label: 'Outlet',
                icon: 'outlet' as const,
                match: { prefix: `${base}/outlet` },
              },
            ]
          : []),
        ...(can.has('manage_charges')
          ? [
              {
                href: `${base}/metode-bayar`,
                label: 'Metode Bayar',
                icon: 'payment' as const,
              },
              {
                href: `${base}/compliment`,
                label: 'Jenis Compliment',
                icon: 'compliment' as const,
              },
            ]
          : []),
        // Bagan Akun milik Core: pemilik dan manager melihat, hanya pemilik yang mengubah.
        ...(isOwner ? [{ href: `${base}/profil-keuangan`, label: 'Profil Keuangan', icon: 'finance' as const }] : []),
        ...(isManager
          ? [{ href: `${base}/bagan-akun`, label: 'Bagan Akun', icon: 'coa' as const, match: { prefix: `${base}/bagan-akun` } }]
          : []),
        // Database hanya memperlihatkan daftar anggota kepada pemilik dan manager.
        ...(isManager
          ? [
              {
                href: `${base}/anggota`,
                label: 'Anggota',
                icon: 'member' as const,
              },
            ]
          : []),
        ...(isOwner
          ? [
              {
                href: `${base}/izin`,
                label: 'Izin',
                icon: 'permission' as const,
              },
            ]
          : []),
        ...(canApprove
          ? [
              {
                href: `${base}/pin`,
                label: 'PIN Persetujuan',
                icon: 'pin' as const,
              },
            ]
          : []),
      ],
    },
  ]
  const groups = allGroups.filter(g => g.items.length > 0)

  // Navigasi bawah di HP per peran; modul lain dibuka dari kotak modul di Beranda. Modul yang
  // izinnya dicabut tidak ada di groups, jadi otomatis hilang dari sini juga.
  const role = me.data?.active ? (me.data.role as Role) : null
  const bottom: Record<Role, string[]> = {
    owner: [base, `${base}/penjualan`, `${base}/laporan/harian`, `${base}/settlement`, `${base}/shift`],
    manager: [base, `${base}/penjualan`, `${base}/shift`, `${base}/meja`, `${base}/menu`],
    cashier: [base, `${base}/penjualan`, '/kasir', `${base}/shift`, `${base}/settlement`],
    waiter: [base, `${base}/meja`, `${base}/pesanan`],
  }
  // Tombol tengah (bulat, melayang): pekerjaan utama tiap peran.
  const primary: Record<Role, string> = {
    owner: `${base}/laporan/harian`,
    manager: `${base}/shift`,
    cashier: '/kasir',
    waiter: `${base}/pesanan`,
  }
  const present = new Set(groups.flatMap(g => g.items.map(i => i.href)))
  // Kotak modul pilihan di Beranda HP; modul lain lewat kotak Lainnya.
  const tiles: Record<Role, string[]> = {
    owner: [`${base}/menu`, `${base}/outlet`, `${base}/anggota`],
    manager: [`${base}/laporan/harian`, `${base}/settlement`, '/kasir'],
    cashier: [`${base}/meja`],
    waiter: [],
  }
  const mobileNav: MobileNav | undefined = role
    ? { hrefs: bottom[role].filter(href => present.has(href)), primary: primary[role], tiles: tiles[role] }
    : undefined
  const outletList = (outlets.data ?? []) as {
    id: string
    code: string
    name: string
    active: boolean
  }[]

  return (
    <AppSplash>
      <AppShell
        businessName={business.data.name}
        email={user.email ?? ''}
        groups={groups}
        signOut={signOut}
        mobileNav={mobileNav}
        headerEnd={
          <OutletSwitch
            businessId={id}
            outlets={outletList}
            current={validChoice(
              chosen ?? undefined,
              outletList.map(o => o.id),
            )}
          />
        }
      >
        {children}
      </AppShell>
    </AppSplash>
  )
}
