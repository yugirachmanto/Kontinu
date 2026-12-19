import Link from 'next/link'
import { PageTitle } from '@/components/page-title'
import { formatPercent } from '@/lib/bom'
import { formatBusinessDate } from '@/lib/shifts'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'

interface Onboarding {
  today: string
  earliest: string
  categories: number
  categories_expensed: number
  items: number
  items_stocked: number
  items_with_price: number
  bom_items_without_price: number
  menus: number
  menus_with_bom: number
  menus_with_draft: number
  indirect_cost_bps: number
  sales_lines_without_cost: number
}

interface Step {
  title: string
  done: boolean
  progress: string
  text: string
  links: { href: string; label: string; primary?: boolean }[]
}

/** Onboarding Inventory (tahap I3a): urutan menyiapkan Item Master, harga awal, BoM, dan HPP untuk penjualan lama. */
export default async function InventoryOnboardingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, user } = await requireUser()
  await requireInventory(supabase, id)
  const [result, me] = await Promise.all([
    supabase.rpc('inventory_onboarding', { target_business: id }),
    supabase.from('memberships').select('role, active').eq('business_id', id).eq('user_id', user.id).maybeSingle(),
  ])

  if (result.error || !result.data) {
    return (
      <div className="space-y-6">
        <PageTitle title="Onboarding Inventory">Langkah awal Inventory: Item Master, harga awal, BoM, dan HPP.</PageTitle>
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Anda tidak punya izin melihat onboarding Inventory. Izin Kelola Item Master diberikan pemilik usaha.
        </p>
      </div>
    )
  }
  const d = result.data as Onboarding
  const isOwner = me.data?.active === true && me.data.role === 'owner'
  const base = `/usaha/${id}`
  const pct = (done: number, total: number) => (total === 0 ? '0%' : `${Math.round((done / total) * 100)}%`)

  const steps: Step[] = [
    {
      title: 'Satuan dan Kategori',
      done: d.categories > 0,
      progress: `${d.categories} kategori`,
      text:
        d.categories_expensed > 0
          ? `${d.categories_expensed} kategori langsung dibebankan (misalnya sayur dan buah), sisanya persediaan. Perlakuan biaya menentukan akun di CoA.`
          : 'Atur perlakuan biaya tiap kategori: Persediaan, atau Langsung Dibebankan untuk sayur, buah, air, dan kemasan.',
      links: [
        { href: `${base}/satuan`, label: 'Satuan' },
        { href: `${base}/item/kategori`, label: 'Kategori Item' },
      ],
    },
    {
      title: 'Item Master',
      done: d.items > 0,
      progress: `${d.items} item aktif`,
      text: 'Tambah item satu per satu, atau impor dari Excel lewat ikon Excel di Daftar Item.',
      links: [{ href: `${base}/item`, label: 'Buka Item Master', primary: d.items === 0 }],
    },
    {
      title: 'Harga Awal',
      done: d.items_stocked > 0 && d.items_with_price >= d.items_stocked,
      progress: `${d.items_with_price} dari ${d.items_stocked} item (${pct(d.items_with_price, d.items_stocked)})`,
      text: `Harga per satuan stok dipakai untuk HPP. Boleh bertanggal mundur sampai ${formatBusinessDate(d.earliest)}. Item yang langsung dibebankan tidak perlu harga.`,
      links: [
        { href: `${base}/inventory/onboarding/impor-harga`, label: 'Impor Harga dari Excel', primary: d.items_with_price < d.items_stocked },
        { href: `${base}/item`, label: 'Isi Satu per Satu' },
      ],
    },
    {
      title: 'BoM Menu',
      done: d.menus > 0 && d.menus_with_bom >= d.menus,
      progress: `${d.menus_with_bom} dari ${d.menus} menu (${pct(d.menus_with_bom, d.menus)})${d.menus_with_draft > 0 ? `, ${d.menus_with_draft} masih draf` : ''}`,
      text: 'Resep bahan per menu. Impor dari Excel membuat draf; periksa lalu setujui sekaligus atau satu per satu.',
      links: [
        { href: `${base}/inventory/onboarding/impor-bom`, label: 'Impor BoM dari Excel', primary: d.menus_with_bom < d.menus },
        { href: `${base}/bom`, label: 'Buka BoM' },
      ],
    },
    {
      title: 'Biaya Tidak Langsung',
      done: d.indirect_cost_bps > 0,
      progress: d.indirect_cost_bps > 0 ? formatPercent(d.indirect_cost_bps) : 'Belum diisi',
      text: 'Persentase di atas HPP bahan untuk biaya yang tidak masuk resep, misalnya gas dan kemasan kecil. Boleh 0 persen.',
      links: [{ href: `${base}/bom`, label: 'Atur di BoM' }],
    },
    {
      title: 'Hitung Ulang HPP',
      done: d.sales_lines_without_cost === 0,
      progress:
        d.sales_lines_without_cost === 0 ? 'Semua baris penjualan punya HPP' : `${d.sales_lines_without_cost} baris penjualan belum punya HPP`,
      text: isOwner
        ? 'Penjualan yang sudah di-Settlement sebelum harga dan BoM siap bisa diisi HPP-nya dari sini.'
        : 'Hanya pemilik yang bisa menghitung ulang HPP untuk penjualan yang sudah di-Settlement.',
      links: isOwner ? [{ href: `${base}/inventory/hitung-ulang`, label: 'Hitung Ulang HPP', primary: d.sales_lines_without_cost > 0 }] : [],
    },
  ]
  const finished = steps.filter(s => s.done).length

  return (
    <div className="space-y-6">
      <PageTitle title="Onboarding Inventory">
        Urutan menyiapkan Inventory sampai HPP penjualan lengkap. Langkah boleh dikerjakan tidak berurutan.
      </PageTitle>
      <div className="rounded-lg border border-line bg-surface-200 px-4 py-3">
        <p className="font-semibold">
          {finished} dari {steps.length} langkah selesai
        </p>
        <div
          className="mt-2 h-2 overflow-hidden rounded-full bg-surface-100"
          role="progressbar"
          aria-valuenow={finished}
          aria-valuemin={0}
          aria-valuemax={steps.length}
        >
          <div className="h-full bg-ink" style={{ width: `${(finished / steps.length) * 100}%` }} />
        </div>
        <p className="hint mt-2">
          Hari bisnis berjalan {formatBusinessDate(d.today)}. Harga dan BoM boleh berlaku mundur paling awal {formatBusinessDate(d.earliest)}.
        </p>
      </div>
      <ol className="space-y-3">
        {steps.map(step => (
          <li key={step.title} className="rounded-lg border border-line px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="heading">{step.title}</h2>
              <span className={step.done ? 'tag tag-ok' : 'tag tag-warn'}>{step.done ? 'Selesai' : 'Belum Selesai'}</span>
            </div>
            <p className="small mt-1 font-medium">{step.progress}</p>
            <p className="small mt-1 text-ink-muted">{step.text}</p>
            {step.links.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {step.links.map(link => (
                  <Link key={link.href} href={link.href} className={link.primary ? 'btn btn-primary' : 'btn'}>
                    {link.label}
                  </Link>
                ))}
              </div>
            )}
          </li>
        ))}
      </ol>
    </div>
  )
}
