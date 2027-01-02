import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { AppShell, type MobileNav, type NavGroup } from '@/components/app-shell'
import { AppSplash } from '@/components/app-splash'
import { OutletSwitch } from '@/components/outlet-switch'
import { allOutlets, validChoice } from '@/lib/outlet-choice'
import { asPosMode } from '@/lib/pos-mode'
import { todayIn } from '@/lib/dashboard'
import { approvalPermissions } from '@/lib/pin'
import { activeProducts, productGroup } from '@/lib/products'
import type { Role } from '@/lib/roles'
import { myPermissions, outletPermissions } from '@/lib/supabase/access'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'
import { signOut } from '../../masuk/actions'

/** Kerangka back office: sidebar bergrup yang bisa diciutkan, header lengket. */
export default async function BusinessLayout({ children, params }: { children: ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, user } = await requireUser()
  const [business, outlets, online, chosen, me, subs, can, ...approve] = await Promise.all([
    supabase.from('businesses').select('id, name').eq('id', id).maybeSingle(),
    // Hanya outlet yang boleh diakses pengguna ini (aturan database).
    supabase.from('outlets').select('id, code, name, active, pos_mode').eq('business_id', id).order('active', { ascending: false }).order('code'),
    // Kanal Online hanya relevan bila jenis pesanan Online aktif di salah satu outlet.
    supabase.from('order_type_settings').select('outlet_id').eq('business_id', id).eq('order_type', 'online').eq('enabled', true).limit(1),
    chosenOutlet(id),
    supabase.from('memberships').select('role, active').eq('business_id', id).eq('user_id', user.id).maybeSingle(),
    // Produk aktif menentukan grup sidebar; database tetap menolak fungsi produk yang tidak aktif.
    supabase.from('subscriptions').select('product, active_until').eq('business_id', id),
    myPermissions(supabase, id, ['close_day', 'take_payment', 'run_shift', 'manage_seating', 'take_order', 'view_sales', 'view_revenue', 'manage_items', 'manage_stock', 'approve_count', 'create_request', 'approve_request', 'manage_purchasing', 'receive_goods', 'verify_invoice', 'pay_vendor', 'petty_cash', 'approve_petty_cash', 'direct_purchase', 'manage_accounting', ...outletPermissions]),
    ...approvalPermissions.map(p => supabase.rpc('can_i', { target_business: id, target_permission: p })),
  ])
  const canApprove = approve.some(r => r.data === true)
  if (!business.data) notFound()
  // Hanya untuk menyusun menu; izin tetap diperiksa database.
  const isOwner = me.data?.role === 'owner' && me.data.active
  const isManager = isOwner || (me.data?.role === 'manager' && me.data.active)

  const base = `/usaha/${id}`
  const active = activeProducts(subs.data ?? [], todayIn('Asia/Jakarta'))
  const pos = active.has('pos')
  const inventory = active.has('purchasing_inventory')
  const outletList = (outlets.data ?? []) as {
    id: string
    code: string
    name: string
    active: boolean
    pos_mode: string
  }[]
  const current = validChoice(
    chosen ?? undefined,
    outletList.map(o => o.id),
  )
  // Tahap M1: Meja dan Pesanan dari HP hanya untuk Mode Lengkap. Outlet terpilih menentukan; di
  // Semua Outlet tampil bila salah satu outlet aktif memakai Mode Lengkap.
  const inScope = current === allOutlets ? outletList.filter(o => o.active) : outletList.filter(o => o.id === current)
  const tableMode = inScope.some(o => asPosMode(o.pos_mode) === 'full')
  // Susunan blueprint 16 Desember (docs/instruksi-pos-v3.md, Tahap S1): Dashboard, grup per produk,
  // Master, Pengaturan. Grup tanpa isi tidak tampil; halaman yang belum dibangun belum dimasukkan.
  const allGroups: NavGroup[] = [
    {
      label: 'Dashboard',
      icon: 'dashboard',
      items: [
        // Dashboard per fungsi tampil bila produknya aktif dan dashboard-nya sudah dibangun; baru Outlet Sales.
        ...(pos ? [{ href: base, label: 'Outlet Sales', icon: 'dashboard' as const, short: 'Beranda' }] : []),
        ...(can.has('view_revenue')
          ? [{ href: `${base}/laporan/harian`, label: 'Laporan', icon: 'report' as const, match: { prefix: `${base}/laporan` } }]
          : []),
      ],
    },
    {
      label: productGroup.pos,
      collapsible: true,
      icon: 'cashier',
      items: !pos
        ? []
        : [
            ...(can.has('take_payment') || can.has('run_shift') ? [{ href: '/kasir', label: 'POS', icon: 'cashier' as const }] : []),
            ...(tableMode && can.has('manage_seating') ? [{ href: `${base}/meja`, label: 'Meja', icon: 'seating' as const }] : []),
            ...(tableMode && can.has('take_order') ? [{ href: `${base}/pesanan`, label: 'Pesanan dari HP', icon: 'order' as const, short: 'Pesanan' }] : []),
            ...(can.has('view_sales') ? [{ href: `${base}/penjualan`, label: 'Penjualan', icon: 'sales' as const }] : []),
            ...(can.has('run_shift') || can.has('close_day') ? [{ href: `${base}/shift`, label: 'Shift', icon: 'shift' as const }] : []),
            ...(can.has('close_day') ? [{ href: `${base}/settlement`, label: 'Settlement', icon: 'settlement' as const }] : []),
          ],
    },
    {
      label: productGroup.purchasing_inventory,
      collapsible: true,
      icon: 'stock',
      // Store Request, PO, dan Vendor sejak tahap P1; Penerimaan dan Invoice sejak P2a; Stok dan Opname sejak tahap I3b.
      items: inventory
        ? [
            ...(can.has('create_request') || can.has('approve_request') || can.has('manage_purchasing')
              ? [{ href: `${base}/pembelian/permintaan`, label: 'Store Request', icon: 'order' as const, short: 'Minta', match: { prefix: `${base}/pembelian/permintaan` } }]
              : []),
            ...(can.has('manage_purchasing') || can.has('view_revenue')
              ? [{ href: `${base}/pembelian/po`, label: 'Purchase Order', icon: 'report' as const, short: 'PO', match: { prefix: `${base}/pembelian/po` } }]
              : []),
            ...(can.has('receive_goods') || can.has('verify_invoice') || can.has('manage_purchasing') || can.has('view_revenue')
              ? [{ href: `${base}/pembelian/penerimaan`, label: 'Penerimaan Barang', icon: 'stock' as const, short: 'Terima', match: { prefix: `${base}/pembelian/penerimaan` } }]
              : []),
            ...(can.has('verify_invoice') || can.has('manage_purchasing') || can.has('view_revenue')
              ? [{ href: `${base}/pembelian/invoice`, label: 'Invoice Pembelian', icon: 'report' as const, short: 'Invoice', match: { prefix: `${base}/pembelian/invoice` } }]
              : []),
            ...(can.has('pay_vendor') || can.has('view_revenue')
              ? [{ href: `${base}/pembelian/pembayaran`, label: 'Pembayaran Vendor', icon: 'report' as const, short: 'Bayar', match: { prefix: `${base}/pembelian/pembayaran` } }]
              : []),
            ...(can.has('petty_cash') || can.has('approve_petty_cash') || can.has('view_revenue')
              ? [{ href: `${base}/pembelian/petty-cash`, label: 'Petty Cash', icon: 'payment' as const, match: { prefix: `${base}/pembelian/petty-cash` } }]
              : []),
            ...(can.has('direct_purchase') || can.has('approve_petty_cash') || isManager
              ? [{ href: `${base}/pembelian/terima-bayar`, label: 'Terima dan Bayar', icon: 'payment' as const, short: 'Beli', match: { prefix: `${base}/pembelian/terima-bayar` } }]
              : []),
            ...(can.has('manage_accounting') && active.has('accounting')
              ? [{ href: `${base}/pembelian/cek-buku`, label: 'Cek Buku Pembelian', icon: 'report' as const, short: 'Cek Buku' }]
              : []),
            ...(can.has('manage_purchasing')
              ? [{ href: `${base}/pembelian/vendor`, label: 'Vendor', icon: 'outlet' as const, match: { prefix: `${base}/pembelian/vendor` } }]
              : []),
            ...(can.has('manage_stock') || can.has('approve_count') || can.has('manage_items') || can.has('view_revenue')
              ? [{ href: `${base}/stok`, label: 'Stok dan Opname', icon: 'stock' as const, short: 'Stok', match: { prefix: `${base}/stok` } }]
              : []),
            ...(isOwner ? [{ href: `${base}/inventory/onboarding`, label: 'Onboarding Inventory', icon: 'stock' as const, short: 'Inventory', match: { prefix: `${base}/inventory` } }] : []),
          ]
        : [],
    },
    // Finance & Accounting, People & Execution, dan Marketing & CRM belum punya halaman: grupnya belum tampil.
    {
      label: 'Master',
      collapsible: true,
      icon: 'menu',
      items: [
        // Kasir dan pelayan hanya melihat menu yang boleh mereka ubah.
        ...(can.has('manage_menu')
          ? [
              { href: `${base}/menu`, label: 'Daftar Menu', icon: 'menu' as const, short: 'Menu' },
              { href: `${base}/menu/pilihan`, label: 'Pilihan Tambahan', icon: 'modifier' as const },
              ...((online.data?.length ?? 0) > 0
                ? [{ href: `${base}/menu/kanal`, label: 'Kanal Online', icon: 'channel' as const, match: { prefix: `${base}/menu/kanal` } }]
                : []),
              // Stall diatur per outlet (tab Stall); halaman ini memilih outletnya (tahap S1 dan K1).
              { href: `${base}/stall`, label: 'Stall', icon: 'stall' as const },
            ]
          : []),
        // Item Master, Satuan (tahap I1), dan BoM (tahap I2): bila Inventory aktif; anggota lain tetap bisa membaca datanya.
        ...(inventory && (can.has('manage_items') || isManager)
          ? [
              { href: `${base}/item`, label: 'Item Master', icon: 'item' as const, match: { prefix: `${base}/item` } },
              { href: `${base}/satuan`, label: 'Satuan', icon: 'uom' as const },
              { href: `${base}/bom`, label: 'BoM', icon: 'bom' as const, match: { prefix: `${base}/bom` } },
            ]
          : []),
        // Bagan Akun milik Core (pindah dari Pengaturan, alamat tetap): pemilik dan manager melihat, hanya pemilik yang mengubah.
        ...(isManager
          ? [{ href: `${base}/bagan-akun`, label: 'Bagan Akun', icon: 'coa' as const, match: { prefix: `${base}/bagan-akun` } }]
          : []),
      ],
    },
    {
      label: 'Pengaturan',
      icon: 'settings',
      items: [
        // Pengaturan per outlet (meja, perangkat, dan lainnya) ada di dalam halaman outlet, bukan menu sendiri.
        ...(outletPermissions.some(p => can.has(p))
          ? [{ href: `${base}/outlet`, label: 'Outlet', icon: 'outlet' as const, match: { prefix: `${base}/outlet` } }]
          : []),
        ...(can.has('manage_charges')
          ? [
              { href: `${base}/metode-bayar`, label: 'Metode Bayar', icon: 'payment' as const },
              { href: `${base}/compliment`, label: 'Jenis Compliment', icon: 'compliment' as const },
            ]
          : []),
        ...(isOwner ? [{ href: `${base}/pengaturan-usaha`, label: 'Pengaturan Usaha', icon: 'finance' as const }] : []),
        // Database hanya memperlihatkan daftar anggota kepada pemilik dan manager.
        ...(isManager ? [{ href: `${base}/anggota`, label: 'Anggota', icon: 'member' as const }] : []),
        ...(isOwner ? [{ href: `${base}/izin`, label: 'Izin', icon: 'permission' as const }] : []),
        ...(canApprove ? [{ href: `${base}/pin`, label: 'PIN Persetujuan', icon: 'pin' as const }] : []),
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
            current={current}
          />
        }
      >
        {children}
      </AppShell>
    </AppSplash>
  )
}
