import { Plus } from 'lucide-react'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { CancelLink, Confirm, Drawer } from '@/components/overlay'
import { PageTitle } from '@/components/page-title'
import { Select } from '@/components/select'
import { todayIn } from '@/lib/dashboard'
import { productGroup, productName, products, type Product } from '@/lib/products'
import { requireUser } from '@/lib/supabase/server'
import { addProduct, stopProduct } from './actions'

type Search = { tambah?: string; nonaktif?: string; produk?: string }
type Row = {
  id: string
  name: string
  created_at: string
  outlets: number
  products: { product: Product; active_until: string | null; active: boolean }[]
}

const dateFormat = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const formatDate = (d: string) => dateFormat.format(new Date(`${d}T00:00:00Z`))

/** Daftar usaha untuk super admin Kontinu: produk aktif tiap usaha, tambah dan nonaktifkan produk. */
export default async function AdminPage({ searchParams }: { searchParams: Promise<Search> }) {
  const search = await searchParams
  const { supabase } = await requireUser()
  const { data, error } = await supabase.rpc('admin_businesses')
  if (error) throw new Error('Daftar usaha tidak bisa dimuat')
  const list = (data ?? []) as Row[]
  const today = todayIn('Asia/Jakarta')
  const adding = list.find(b => b.id === search.tambah)
  const stopping = list.find(b => b.id === search.nonaktif)
  const stopProductRow = stopping?.products.find(p => p.product === search.produk && p.active)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageTitle title="Daftar Usaha">Produk aktif tiap usaha. Menonaktifkan produk menyembunyikan halamannya tanpa menghapus data.</PageTitle>
        <Link href="/admin/baru" className="btn btn-primary">
          <Plus className="size-4" aria-hidden="true" />
          Usaha Baru
        </Link>
      </div>

      {list.length === 0 ? (
        <div className="rounded-lg border border-line bg-surface-200 px-4 py-8 text-center">
          <p className="font-semibold">Belum ada usaha</p>
          <p className="small mt-1 text-ink-muted">Buat usaha pertama dan undang pemiliknya.</p>
          <Link href="/admin/baru" className="btn btn-primary mt-4">
            Buat Usaha
          </Link>
        </div>
      ) : (
        <ul className="space-y-4">
          {list.map(b => (
            <li key={b.id} className="card space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="heading truncate">{b.name}</h2>
                  <p className="small text-ink-muted">
                    {b.outlets.toLocaleString('id-ID')} outlet, dibuat {formatDate(b.created_at.slice(0, 10))}
                  </p>
                </div>
                <Link href={`/admin?tambah=${b.id}`} className="btn" scroll={false}>
                  <Plus className="size-4" aria-hidden="true" />
                  Tambah Produk
                </Link>
              </div>
              <ul className="divide-y divide-line rounded-md border border-line">
                {b.products.map(p => (
                  <li key={p.product} className="flex flex-wrap items-center gap-3 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">{productName[p.product] ?? p.product}</p>
                      <p className="small text-ink-muted">
                        {productGroup[p.product]} ·{' '}
                        {p.active_until ? `${p.active ? 'Berlaku sampai' : 'Berakhir'} ${formatDate(p.active_until)}` : 'Tanpa Batas Waktu'}
                      </p>
                    </div>
                    <span className={p.active ? 'tag tag-ok' : 'tag'}>{p.active ? 'Aktif' : 'Nonaktif'}</span>
                    {p.active && (
                      <Link href={`/admin?nonaktif=${b.id}&produk=${p.product}`} className="btn btn-danger" scroll={false}>
                        Nonaktifkan
                      </Link>
                    )}
                  </li>
                ))}
                {b.products.length === 0 && <li className="small px-3 py-2 text-ink-muted">Belum ada produk.</li>}
              </ul>
            </li>
          ))}
        </ul>
      )}

      {adding && (
        <Drawer title={`Tambah Produk: ${adding.name}`} closeHref="/admin">
          <ActionForm action={addProduct} submit="Simpan Produk" extra={<CancelLink href="/admin" />}>
            <input type="hidden" name="business" value={adding.id} />
            <Select
              label="Produk"
              name="product"
              placeholder="Pilih produk"
              options={products.map(p => {
                const current = adding.products.find(x => x.product === p)
                return {
                  value: p,
                  label: `${productName[p]} (${productGroup[p]})`,
                  hint: current?.active
                    ? 'Sudah aktif; simpan untuk mengubah tanggal berlaku'
                    : current
                      ? 'Pernah aktif; diaktifkan lagi'
                      : undefined,
                }
              })}
            />
            <label className="block">
              Berlaku Sampai (Opsional)
              <input className="field" type="date" name="until" min={today} />
              <span className="hint">Kosongkan untuk tanpa batas waktu.</span>
            </label>
            <p className="small text-ink-muted">
              Menambah Inventory memunculkan grup Procurement & Supply Chain dan halaman Onboarding Inventory untuk pemilik usaha.
            </p>
          </ActionForm>
        </Drawer>
      )}

      {stopping && stopProductRow && (
        <Confirm title={`Nonaktifkan ${productName[stopProductRow.product]} di ${stopping.name}?`} closeHref="/admin">
          <p className="text-ink-muted">
            Produk berlaku sampai kemarin. Halaman {productGroup[stopProductRow.product]} hilang dari usaha ini, tetapi datanya tetap tersimpan dan
            kembali saat produk ditambahkan lagi.
          </p>
          <ActionForm action={stopProduct} submit="Nonaktifkan" variant="danger-solid" extra={<CancelLink href="/admin" />}>
            <input type="hidden" name="business" value={stopping.id} />
            <input type="hidden" name="product" value={stopProductRow.product} />
          </ActionForm>
        </Confirm>
      )}
    </div>
  )
}
