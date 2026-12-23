import { ChevronRight, Plus, Search } from 'lucide-react'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { CancelLink, Confirm, Drawer } from '@/components/overlay'
import { PageTitle } from '@/components/page-title'
import { Select } from '@/components/select'
import { todayIn } from '@/lib/dashboard'
import { asPosMode, posModeHint, posModeName } from '@/lib/pos-mode'
import { productGroup, productName, products, type Product } from '@/lib/products'
import { requireUser } from '@/lib/supabase/server'
import { timezoneName, timezones } from '@/lib/outlet'
import { posModes } from '@/lib/pos-mode'
import { addOutletByAdmin, addProduct, setPosMode, stopProduct } from './actions'

type Search = { q?: string; usaha?: string; nonaktif?: string; mode?: string }
type Sub = { product: Product; active_until: string | null; active: boolean }
type OutletRow = { id: string; code: string; name: string; active: boolean; pos_mode: string }
type Row = { id: string; name: string; created_at: string; outlets: number; outlet_list?: OutletRow[]; products: Sub[] }

/** Produk aktif yang berakhir dalam sekian hari ditandai kuning. */
const SOON_DAYS = 14

const dateFormat = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const shortFormat = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const formatDate = (d: string) => dateFormat.format(new Date(`${d}T00:00:00Z`))
const formatShort = (d: string) => shortFormat.format(new Date(`${d}T00:00:00Z`))
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

/** Daftar usaha untuk super admin Kontinu. Satu baris per usaha; detail, tambah, dan nonaktifkan produk di panel. */
export default async function AdminPage({ searchParams }: { searchParams: Promise<Search> }) {
  const search = await searchParams
  const { supabase } = await requireUser()
  const { data, error } = await supabase.rpc('admin_businesses')
  if (error) throw new Error('Daftar usaha tidak bisa dimuat')
  const all = (data ?? []) as Row[]
  const today = todayIn('Asia/Jakarta')
  const q = (search.q ?? '').trim()
  const list = q ? all.filter(b => b.name.toLowerCase().includes(q.toLowerCase())) : all

  const soon = (p: Sub) => p.active && p.active_until !== null && daysBetween(today, p.active_until) <= SOON_DAYS
  const activeCount = all.reduce((n, b) => n + b.products.filter(p => p.active).length, 0)
  const soonCount = all.reduce((n, b) => n + b.products.filter(soon).length, 0)

  const listHref = q ? `/admin?q=${encodeURIComponent(q)}` : '/admin'
  const withQ = (params: string) => `/admin?${q ? `q=${encodeURIComponent(q)}&` : ''}${params}`
  const open = all.find(b => b.id === search.usaha)
  const openHref = open ? withQ(`usaha=${open.id}`) : listHref
  const stopping = open?.products.find(p => p.product === search.nonaktif && p.active)
  // Ganti mode satu outlet: konfirmasi di atas panel usaha.
  const switching = open?.outlet_list?.find(o => o.id === search.mode)
  const switchTo = switching && (asPosMode(switching.pos_mode) === 'full' ? 'simple' : 'full')
  const dialog = stopping || switching

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageTitle title="Daftar Usaha">Produk aktif tiap usaha. Menonaktifkan produk menyembunyikan halamannya tanpa menghapus data.</PageTitle>
        <Link href="/admin/baru" className="btn btn-primary">
          <Plus className="size-4" aria-hidden="true" />
          Usaha Baru
        </Link>
      </div>

      {all.length === 0 ? (
        <div className="rounded-lg border border-line bg-surface-200 px-4 py-8 text-center">
          <p className="font-semibold">Belum ada usaha</p>
          <p className="small mt-1 text-ink-muted">Buat usaha pertama dan undang pemiliknya.</p>
          <Link href="/admin/baru" className="btn btn-primary mt-4">
            Buat Usaha
          </Link>
        </div>
      ) : (
        <div className="max-w-3xl space-y-3">
          <form method="get" action="/admin" role="search" className="flex items-end gap-2">
            <label className="block min-w-0 flex-1">
              Cari Usaha
              <input className="field" type="search" name="q" defaultValue={q} placeholder="Nama usaha" autoComplete="off" />
            </label>
            <button type="submit" className="btn btn-icon tip" aria-label="Cari" data-tip="Cari">
              <Search className="size-4" aria-hidden="true" />
            </button>
          </form>

          <p className="small text-ink-muted">
            {all.length.toLocaleString('id-ID')} usaha, {activeCount.toLocaleString('id-ID')} produk aktif
            {soonCount > 0 && `, ${soonCount.toLocaleString('id-ID')} berakhir dalam ${SOON_DAYS} hari`}
          </p>

          {list.length === 0 ? (
            <div className="rounded-lg border border-line bg-surface-200 px-4 py-8 text-center">
              <p className="font-semibold">Tidak ada usaha bernama “{q}”</p>
              <Link href="/admin" className="btn mt-4">
                Tampilkan Semua Usaha
              </Link>
            </div>
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface-200 shadow-card">
              {list.map(b => {
                const shown = b.products.filter(p => p.active)
                return (
                  <li key={b.id}>
                    <Link
                      href={withQ(`usaha=${b.id}`)}
                      scroll={false}
                      className="flex items-center gap-3 px-4 py-3 hover:bg-surface-100 focus-visible:bg-surface-100"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold">{b.name}</p>
                        <p className="small text-ink-muted">{b.outlets.toLocaleString('id-ID')} outlet</p>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {shown.map(p => (
                            <span key={p.product} className={soon(p) ? 'tag tag-warn' : 'tag tag-ok'}>
                              {productName[p.product] ?? p.product}
                              {p.active_until && ` s.d. ${formatShort(p.active_until)}`}
                            </span>
                          ))}
                          {shown.length === 0 && <span className="tag">Tanpa Produk Aktif</span>}
                        </div>
                      </div>
                      <ChevronRight className="size-5 shrink-0 text-ink-muted" aria-hidden="true" />
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      {open && !dialog && (
        <Drawer title={open.name} closeHref={listHref}>
          <div className="space-y-6">
            <p className="small text-ink-muted">
              {open.outlets.toLocaleString('id-ID')} outlet, dibuat {formatDate(open.created_at.slice(0, 10))}
            </p>

            <section className="space-y-2">
              <h3 className="heading">Outlet dan Mode POS</h3>
              <p className="small text-ink-muted">
                Mode ditetapkan Kontinu bersama pihak usaha. Pengguna usaha hanya melihat modenya. Outlet baru hanya ditambahkan di sini, bersama Mode POS-nya.
              </p>
              <ul className="divide-y divide-line rounded-md border border-line">
                {(open.outlet_list ?? []).map(o => {
                  const mode = asPosMode(o.pos_mode)
                  return (
                    <li key={o.id} className="flex items-start gap-3 px-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold">
                          {o.name} <span className="small font-normal text-ink-muted">{o.code}</span>
                        </p>
                        <p className="small text-ink-muted">{posModeHint[mode]}</p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className={mode === 'simple' ? 'tag tag-warn' : 'tag tag-ok'}>{posModeName[mode]}</span>
                        {!o.active && <span className="tag">Nonaktif</span>}
                        <Link href={withQ(`usaha=${open.id}&mode=${o.id}`)} scroll={false} className="small text-brand-strong hover:underline">
                          Ganti ke {posModeName[mode === 'full' ? 'simple' : 'full']}
                        </Link>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>

            <section className="space-y-2 border-t border-line pt-4">
              <h3 className="heading">Tambah Outlet</h3>
              <p className="small text-ink-muted">Pemilik meminta outlet baru lewat Kontinu. Kode tidak bisa diubah setelah dibuat.</p>
              <ActionForm action={addOutletByAdmin} submit="Tambah Outlet" extra={<CancelLink href={listHref} />}>
                <input type="hidden" name="business" value={open.id} />
                <label className="block">
                  Nama Outlet
                  <input className="field" name="name" required />
                </label>
                <label className="block">
                  Kode Outlet
                  <input className="field font-mono uppercase" name="code" pattern="[A-Za-z0-9]{2,8}" maxLength={8} autoCapitalize="characters" required />
                  <span className="hint">2–8 huruf atau angka, muncul di nomor struk.</span>
                </label>
                <Select label="Zona Waktu" name="timezone" defaultValue="Asia/Jakarta" options={timezones.map(tz => ({ value: tz, label: timezoneName[tz] }))} />
                <Select
                  label="Mode POS"
                  name="pos_mode"
                  defaultValue="full"
                  options={posModes.map(m => ({ value: m, label: posModeName[m], hint: posModeHint[m] }))}
                />
              </ActionForm>
            </section>

            <section className="space-y-2 border-t border-line pt-4">
              <h3 className="heading">Produk</h3>
              {open.products.length === 0 ? (
                <p className="small text-ink-muted">Belum ada produk.</p>
              ) : (
                <ul className="divide-y divide-line rounded-md border border-line">
                  {open.products.map(p => (
                    <li key={p.product} className="flex items-start gap-3 px-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold">{productName[p.product] ?? p.product}</p>
                        <p className="small text-ink-muted">{productGroup[p.product]}</p>
                        <p className="small text-ink-muted">
                          {p.active_until ? `${p.active ? 'Berlaku sampai' : 'Berakhir'} ${formatDate(p.active_until)}` : 'Tanpa batas waktu'}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className={!p.active ? 'tag' : soon(p) ? 'tag tag-warn' : 'tag tag-ok'}>{p.active ? 'Aktif' : 'Nonaktif'}</span>
                        {p.active && (
                          <Link href={withQ(`usaha=${open.id}&nonaktif=${p.product}`)} scroll={false} className="small text-error hover:underline">
                            Nonaktifkan
                          </Link>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="space-y-2 border-t border-line pt-4">
              <h3 className="heading">Tambah atau Perpanjang Produk</h3>
              <ActionForm action={addProduct} submit="Simpan Produk" extra={<CancelLink href={listHref} />}>
                <input type="hidden" name="business" value={open.id} />
                <Select
                  label="Produk"
                  name="product"
                  placeholder="Pilih produk"
                  defaultValue={products.find(p => !open.products.some(x => x.product === p && x.active)) ?? products[0]}
                  options={products.map(p => {
                    const current = open.products.find(x => x.product === p)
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
            </section>
          </div>
        </Drawer>
      )}

      {open && switching && switchTo && (
        <Confirm title={`Ganti ${switching.name} ke ${posModeName[switchTo]}?`} closeHref={openHref}>
          {switchTo === 'simple' ? (
            <p className="text-ink-muted">
              Kasir di outlet ini menjadi bayar di depan saja, satu kolom untuk HP. Meja, Pesanan dari HP, pisah bill, dan tagihan sementara tidak
              tersedia lagi. Ditolak bila masih ada meja terbuka, meja terisi, atau pesanan HP pelayan yang belum diterima. Kasir perlu memuat ulang
              aplikasi.
            </p>
          ) : (
            <p className="text-ink-muted">
              Kasir di outlet ini kembali punya meja, Pesanan dari HP, pisah bill, dan tagihan sementara. Meja perlu diatur di halaman outlet bila
              belum ada. Kasir perlu memuat ulang aplikasi.
            </p>
          )}
          <ActionForm action={setPosMode} submit={`Ganti ke ${posModeName[switchTo]}`} extra={<CancelLink href={openHref} />}>
            <input type="hidden" name="business" value={open.id} />
            <input type="hidden" name="outlet" value={switching.id} />
            <input type="hidden" name="mode" value={switchTo} />
          </ActionForm>
        </Confirm>
      )}

      {open && stopping && (
        <Confirm title={`Nonaktifkan ${productName[stopping.product]} di ${open.name}?`} closeHref={openHref}>
          <p className="text-ink-muted">
            Produk berlaku sampai kemarin. Halaman {productGroup[stopping.product]} hilang dari usaha ini, tetapi datanya tetap tersimpan dan kembali
            saat produk ditambahkan lagi.
          </p>
          <ActionForm action={stopProduct} submit="Nonaktifkan" variant="danger-solid" extra={<CancelLink href={openHref} />}>
            <input type="hidden" name="business" value={open.id} />
            <input type="hidden" name="product" value={stopping.product} />
          </ActionForm>
        </Confirm>
      )}
    </div>
  )
}
