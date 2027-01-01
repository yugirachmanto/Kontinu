import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { PageTitle } from '@/components/page-title'
import { Select } from '@/components/select'
import {
  configurableRoles,
  defaultPermission,
  permissionName,
  permissions,
  type ConfigurableRole,
  type Override,
  type Permission,
} from '@/lib/permissions'
import { todayIn } from '@/lib/dashboard'
import { activeProducts } from '@/lib/products'
import { roleName, type Role } from '@/lib/roles'
import { requireUser } from '@/lib/supabase/server'
import { saveMemberPermissions, saveRolePermissions } from './actions'

const permissionHelp: Record<Permission, string> = {
  manage_menu:
    'Menambah dan mengubah kategori, menu, harga dasar, pilihan tambahan, dan kanal online beserta harganya, serta harga, ketersediaan, dan kanal aktif di outlet yang boleh diakses.',
  manage_charges:
    'Mengubah tarif pajak dan service charge, apakah sudah termasuk harga, pembulatan tunai, jenis pesanan (aktif, nomor antrean, kena service), metode bayar dan outlet tempat metode itu aktif, serta modal awal bawaan laci kas, di outlet yang boleh diakses. Berlaku untuk pesanan baru.',
  manage_receipt:
    'Mengubah logo, alamat, telepon, NPWP, dan teks penutup yang dicetak di struk pelanggan outlet yang boleh diakses.',
  manage_tables: 'Menambah, mengubah, dan menonaktifkan meja, serta mengelola area meja di outlet yang boleh diakses.',
  manage_seating:
    'Memasangkan pesanan Makan di Tempat ke meja, menandai Pelanggan Pulang, dan menandai Meja Siap setelah dibersihkan, di outlet yang boleh diakses.',
  take_order:
    'Mengirim pesanan meja dari HP sendiri (menu Pesanan dari HP) ke tablet kasir yang sedang membuka shift. Kasir yang menerima dan mencetak tiket dapurnya; pembayaran tetap di kasir.',
  manage_devices:
    'Menambah perangkat kasir dan membuat kode pasangnya, memilih kasir utama, mengganti nama, dan mencabut perangkat di outlet yang boleh diakses.',
  run_shift:
    'Membuka shift dengan modal awal dan menutupnya dengan hitung kas, dari perangkat kasir yang terpasang di outlet yang boleh diakses.',
  take_payment:
    'Mencatat penjualan dan menerima pembayaran (tunai, non-tunai, bayar campur) dari perangkat kasir di outlet yang boleh diakses, selama shift terbuka di perangkat itu.',
  view_sales:
    'Melihat struk penjualan outlet yang boleh diakses: di kasir untuk shift yang sedang buka, dan di back office (menu Penjualan) per outlet, hari bisnis, dan shift. Tanpa Lihat Ringkasan Lengkap, Ringkasan hanya berisi jumlah transaksi, porsi, dan void hari ini, tanpa rupiah.',
  view_revenue:
    'Melihat Ringkasan lengkap (pendapatan, diskon, rincian pembayaran, grafik, dan pembanding) untuk periode mana pun dan semua outlet yang boleh diakses, serta menu Laporan.',
  give_discount:
    'Memberi diskon di kasir tanpa PIN, dan menyetujui diskon kasir lain dengan PIN. Atur PIN di menu PIN Persetujuan.',
  give_compliment:
    'Memberi compliment (item atau pesanan gratis) di kasir tanpa PIN, dan menyetujui compliment kasir lain dengan PIN.',
  void_sale:
    'Membatalkan struk sebelum Settlement tanpa PIN, dan menyetujui void kasir lain dengan PIN.',
  close_day:
    'Settlement: menutup hari bisnis outlet yang boleh diakses setelah semua shift ditutup dan antrean kasir terkirim, lalu menyimpan ringkasannya. Shift berikutnya membuka hari bisnis baru.',
  manage_items:
    'Menambah dan mengubah Item Master, satuan, kategori item beserta akun persediaannya, satuan beli, dan item aktif per outlet, termasuk impor dari Excel. Hanya bila Inventory aktif.',
  manage_stock:
    'Menghitung stok (opname) di outlet yang boleh diakses, lalu mengajukan hasil hitungnya. Hanya bila Inventory aktif.',
  approve_count:
    'Menyetujui atau menolak opname yang diajukan orang lain. Penghitung tidak bisa menyetujui opname miliknya sendiri, termasuk pemilik. Opname pertama di sebuah outlet menjadi Stock Awal. Hanya bila Inventory aktif.',
  manage_accounting:
    'Membaca Neraca Saldo dan jurnal, memposting atau menolak Draf Jurnal, menutup bulan, dan membuat Adjusting Journal untuk bulan yang sudah Final. Berlaku untuk semua outlet usaha. Hanya bila Accounting aktif.',
  create_request:
    'Meminta barang dari Item Master untuk outlet yang boleh diakses. Berikan kepada Store Keeper. Hanya bila Inventory aktif.',
  approve_request:
    'Menyetujui atau menolak Store Request. Orang yang punya izin Buat dan Setujui boleh menyetujui permintaannya sendiri. Hanya bila Inventory aktif.',
  manage_purchasing:
    'Mengelola vendor, membuat dan mengirim Purchase Order, melihat harga beli, menutup sisa PO, dan menyetujui selisih harga invoice di atas toleransi. Hanya bila Inventory aktif.',
  receive_goods:
    'Mencatat barang yang datang (GR) beserta foto buktinya di outlet yang boleh diakses, tanpa melihat harga PO. Berikan kepada Store Keeper atau penerima barang. Hanya bila Inventory aktif.',
  verify_invoice:
    'Mencocokkan invoice vendor dengan barang yang diterima, membatalkan invoice, dan membatalkan GR sesudah tutup hari. Hanya bila Inventory aktif.',
  pay_vendor:
    'Mencatat pembayaran ke vendor, pengembalian lebih bayar, dan membatalkan catatan yang salah di outlet yang boleh diakses. Aplikasi hanya mencatat; transfernya tetap di bank. Hanya bila Inventory aktif.',
  petty_cash:
    'Mencatat pengeluaran petty cash, mengajukan isi ulang, dan hitung fisik di outlet yang boleh diakses. Hanya bila Inventory aktif.',
  approve_petty_cash:
    'Menyetujui isi ulang dan mencatat transfernya, serta menyetujui atau menolak pengeluaran di atas Batas AP - PC dan pembelian Terima dan Bayar di atas batas. Hanya bila Inventory aktif.',
  approve_own_petty_cash:
    'Boleh menyetujui pengajuan atau catatan petty cash miliknya sendiri. Diperlukan bersama Setujui Petty Cash. Pemilik selalu boleh.',
  direct_purchase:
    'Mencatat belanja mendadak di menu Terima dan Bayar: barang diterima dan dibayar dari petty cash di satu layar, tanpa perlu izin Terima Barang atau Petty Cash. Membayar dari bank juga perlu izin Bayar Vendor. Hanya bila Inventory aktif.',
  reopen_day:
    'Membuka lagi hari terakhir yang sudah di-Settlement (paling lama 7 hari) untuk koreksi, dengan alasan. Settlement berikutnya menyimpan ringkasan versi baru.',
}

export default async function PermissionsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, user } = await requireUser()
  const [members, rolePermissions, memberPermissions, subs] = await Promise.all([
    supabase.from('memberships').select('user_id, role, active').eq('business_id', id),
    supabase.from('role_permissions').select('role, permission, allowed').eq('business_id', id),
    supabase.from('member_permissions').select('user_id, permission, allowed').eq('business_id', id),
    supabase.from('subscriptions').select('product, active_until').eq('business_id', id),
  ])
  if (members.error || rolePermissions.error || memberPermissions.error) throw new Error('Data tidak bisa dimuat')
  // Hanya untuk tampilan; fungsi database yang menolak bila bukan pemilik.
  const isOwner = members.data.some(m => m.user_id === user.id && m.role === 'owner' && m.active)
  if (!isOwner) notFound()

  // Izin produk lain hanya tampil bila produknya aktif.
  const inventory = activeProducts(subs.data ?? [], todayIn('Asia/Jakarta')).has('purchasing_inventory')
  const accounting = activeProducts(subs.data ?? [], todayIn('Asia/Jakarta')).has('accounting')
  const shown = permissions.filter(
    p => (!['manage_items', 'manage_stock', 'approve_count', 'create_request', 'approve_request', 'manage_purchasing', 'receive_goods', 'verify_invoice', 'pay_vendor', 'petty_cash', 'approve_petty_cash', 'approve_own_petty_cash'].includes(p) || inventory) && (p !== 'manage_accounting' || accounting),
  )

  const others = members.data.filter(m => m.role !== 'owner' && m.active)
  const profiles = await supabase
    .from('profiles')
    .select('user_id, full_name')
    .in('user_id', others.map(m => m.user_id))
  const names = new Map(profiles.data?.map(p => [p.user_id, p.full_name]))

  const roleAllows = (role: ConfigurableRole, permission: Permission) =>
    rolePermissions.data.find(r => r.role === role && r.permission === permission)?.allowed ??
    defaultPermission[permission][role]
  const memberOverride = (userId: string, permission: Permission): Override => {
    const row = memberPermissions.data.find(r => r.user_id === userId && r.permission === permission)
    return row ? (row.allowed ? 'allow' : 'deny') : 'role'
  }

  return (
    <div className="space-y-6">
      <div>
        <PageTitle title="Izin">Pemilik selalu boleh semuanya. Atur per peran, lalu buat pengecualian untuk orang tertentu bila perlu.</PageTitle>
      </div>

      {shown.map(permission => (
        <section key={permission} aria-labelledby={`izin-${permission}`} className="rounded-lg border border-line bg-surface-200">
          <div className="border-b border-line px-6 py-4">
            <h2 id={`izin-${permission}`} className="heading">
              {permissionName[permission]}
            </h2>
            <p className="small mt-1 text-ink-muted">{permissionHelp[permission]}</p>
          </div>

          <div className="grid divide-line lg:grid-cols-2 lg:divide-x">
            <div className="p-6">
              <h3 className="caps mb-3">Per Peran</h3>
              <ActionForm action={saveRolePermissions} submit="Simpan Izin Peran">
                <input type="hidden" name="business" value={id} />
                <input type="hidden" name="permission" value={permission} />
                <ul className="divide-y divide-line rounded-md border border-line">
                  <li className="flex h-12 items-center justify-between px-4 text-ink-muted">
                    {roleName.owner}
                    <span className="small">Selalu Boleh</span>
                  </li>
                  {configurableRoles.map(role => (
                    <li key={role}>
                      <label className="flex h-12 cursor-pointer items-center justify-between px-4 hover:bg-surface-100">
                        {roleName[role]}
                        <input
                          type="checkbox"
                          role="switch"
                          name="role"
                          value={role}
                          defaultChecked={roleAllows(role, permission)}
                          className="switch"
                        />
                      </label>
                    </li>
                  ))}
                </ul>
              </ActionForm>
            </div>

            <div className="border-t border-line p-6 lg:border-t-0">
              <h3 className="caps mb-3">Pengecualian per Orang</h3>
              {others.length === 0 ? (
                <p className="small rounded-md border border-dashed border-line px-4 py-6 text-center text-ink-muted">
                  Belum ada anggota selain pemilik. Undang anggota dari menu Anggota.
                </p>
              ) : (
                <ActionForm action={saveMemberPermissions} submit="Simpan Pengecualian">
                  <input type="hidden" name="business" value={id} />
                  <input type="hidden" name="permission" value={permission} />
                  <div className="space-y-3">
                    {others.map(member => {
                      const role = member.role as ConfigurableRole
                      return (
                        <Select
                          key={member.user_id}
                          label={`${names.get(member.user_id) || 'Tanpa Nama'} · ${roleName[member.role as Role]}`}
                          name={`member:${member.user_id}`}
                          defaultValue={memberOverride(member.user_id, permission)}
                          options={[
                            {
                              value: 'role',
                              label: 'Ikut Peran',
                              hint: `${roleName[role]} saat ini ${roleAllows(role, permission) ? 'boleh' : 'tidak boleh'}`,
                            },
                            { value: 'allow', label: 'Selalu Boleh' },
                            { value: 'deny', label: 'Tidak Boleh' },
                          ]}
                        />
                      )
                    })}
                  </div>
                </ActionForm>
              )}
            </div>
          </div>
        </section>
      ))}
    </div>
  )
}
