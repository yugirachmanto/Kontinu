import { ArrowDownRight, ArrowUpRight, ChevronRight } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { BreakdownList } from '@/components/breakdown-list'
import { ChannelLogo } from '@/components/channel-logo'
import { SalesChart, type ChartBar } from '@/components/sales-chart'
import {
  average,
  change,
  dayCount,
  formatHour,
  formatShortDate,
  periodName,
  periods,
  resolvePeriod,
  todayIn,
  type DashboardData,
} from '@/lib/dashboard'
import { formatRupiah } from '@/lib/menu'
import { orderTypeName, type OrderType } from '@/lib/order-types'
import { paymentKindName, type PaymentKind } from '@/lib/payment-methods'
import { roleName, type Role } from '@/lib/roles'
import { formatBusinessDate } from '@/lib/shifts'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'

const productName: Record<string, string> = {
  pos: 'Kontinu POS',
  purchasing_inventory: 'Pembelian & Stok',
  accounting: 'Akuntansi',
  hris: 'HRIS',
  crm: 'CRM',
}

const dateFormat = new Intl.DateTimeFormat('id-ID', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
})

/** Perubahan dibanding periode sebelumnya: panah + kata, tidak warna saja. */
function Change({ current, previous }: { current: number; previous: number }) {
  const pct = change(current, previous)
  if (pct === null) return <p className="small mt-1 text-ink-muted">Tidak ada pembanding</p>
  const rounded = Math.round(pct)
  if (rounded === 0) return <p className="small mt-1 text-ink-muted">Sama dengan periode sebelumnya</p>
  const up = rounded > 0
  const Icon = up ? ArrowUpRight : ArrowDownRight
  return (
    <p className="small mt-1 flex flex-wrap items-center gap-x-1">
      <span className={`inline-flex items-center gap-1 ${up ? 'text-brand-strong' : 'text-error'}`}>
        <Icon className="size-4" aria-hidden="true" />
        {up ? 'Naik' : 'Turun'} {Math.abs(rounded).toLocaleString('id-ID')}%
      </span>
      <span className="text-ink-muted">dari periode sebelumnya</span>
    </p>
  )
}

function Stat({ label, value, children }: { label: string; value: ReactNode; children?: ReactNode }) {
  return (
    <div className="stat">
      <p className="caps">{label}</p>
      <p className="mt-2 font-mono text-[24px] leading-8 font-medium">{value}</p>
      {children}
    </div>
  )
}

type Search = { periode?: string; dari?: string; sampai?: string }
type OutletRow = {
  id: string
  code: string
  name: string
  active: boolean
  timezone: string
}

/** Ringkasan: penjualan (angka utama dan grafik), lalu outlet dan langganan untuk pemilik dan manager. */
export default async function OverviewPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const { id } = await params
  const search = await searchParams
  const { supabase, user } = await requireUser()
  const [business, outlets, me, subscriptions, canView, chosen] = await Promise.all([
    supabase.from('businesses').select('name').eq('id', id).maybeSingle(),
    supabase.from('outlets').select('id, code, name, active, timezone').eq('business_id', id).order('active', { ascending: false }).order('code'),
    supabase.from('memberships').select('role, active').eq('business_id', id).eq('user_id', user.id).maybeSingle(),
    supabase.from('subscriptions').select('product, active_until').eq('business_id', id),
    supabase.rpc('can_i', {
      target_business: id,
      target_permission: 'view_sales',
    }),
    chosenOutlet(id),
  ])
  if (!business.data) notFound()
  if (outlets.error) throw new Error('Data tidak bisa dimuat')

  const role = me.data?.active ? (me.data.role as Role) : null
  // Outlet dipilih di header. Pemilik dan manager bisa Semua Outlet dan memilih periode; selain itu hari ini, satu outlet.
  const isManager = role === 'owner' || role === 'manager'
  const base = `/usaha/${id}`
  const list = outlets.data as OutletRow[]
  const outlet = list.find(o => o.id === chosen) ?? (isManager ? undefined : list[0])
  const today = todayIn(outlet?.timezone ?? list[0]?.timezone ?? 'Asia/Jakarta')
  const range = isManager ? resolvePeriod(search.periode, today, search.dari, search.sampai) : resolvePeriod('hari-ini', today)

  const dash =
    canView.data === true && list.length > 0
      ? await supabase.rpc('sales_dashboard', {
          target_business: id,
          target_outlet: outlet?.id ?? null,
          from_date: range.from,
          to_date: range.to,
        })
      : null
  if (dash?.error) throw new Error('Ringkasan tidak bisa dimuat')
  const data = dash?.data as DashboardData | undefined

  const href = (extra: Partial<Record<keyof Search, string | null>>) => {
    const merged = {
      periode: range.period as string,
      dari: range.from,
      sampai: range.to,
      ...extra,
    }
    const p = new URLSearchParams()
    if (merged.periode && merged.periode !== 'hari-ini') p.set('periode', merged.periode)
    if (merged.periode === 'rentang') {
      p.set('dari', merged.dari ?? range.from)
      p.set('sampai', merged.sampai ?? range.to)
    }
    const qs = p.toString()
    return qs ? `${base}?${qs}` : base
  }

  const single = range.from === range.to
  const rangeLabel = single ? formatBusinessDate(range.from) : `${formatBusinessDate(range.from)} – ${formatBusinessDate(range.to)}`
  const bars: ChartBar[] = !data
    ? []
    : single
      ? data.by_hour.map(h => ({
          key: String(h.hour),
          label: formatHour(h.hour).slice(0, 2),
          title: `${formatHour(h.hour)}–${formatHour((h.hour + 1) % 24)}`,
          value: h.net,
          receipts: h.receipts,
        }))
      : data.by_day.map(d => {
          // Database mengirim tanggal sebagai '2026-12-09T00:00:00'; cukup bagian tanggalnya.
          const date = d.date.slice(0, 10)
          return {
            key: date,
            label: formatShortDate(date),
            title: formatBusinessDate(date),
            value: d.net,
            receipts: d.receipts,
          }
        })
  // Paling banyak sekitar 6 label tanggal supaya muat di layar HP.
  const labelEvery = single ? 3 : Math.max(1, Math.ceil(bars.length / 6))

  return (
    <div className="space-y-8">
      <div>
        <h1 className="title">{business.data.name}</h1>
        {role && <p className="small mt-1 text-ink-muted">Anda masuk sebagai {roleName[role]}.</p>}
        {role === 'waiter' && (
          <Link href={`${base}/meja`} className="btn btn-primary btn-lg mt-4">
            Buka Meja
          </Link>
        )}
      </div>

      {data && (
        <section className="space-y-4" aria-labelledby="ringkasan-penjualan">
          <div>
            <h2 id="ringkasan-penjualan" className="heading">
              {isManager ? 'Penjualan' : 'Penjualan Hari Ini'}
            </h2>
            <p className="small text-ink-muted">
              {rangeLabel} · {outlet ? `${outlet.code} ${outlet.name}` : `Semua Outlet (${data.outlets})`}
            </p>
          </div>

          {/* Periode; outlet dipilih di header. */}
          {isManager && (
            <nav aria-label="Pilih periode" className="flex flex-wrap items-center gap-2">
              {periods.map(p => (
                <Link
                  key={p}
                  href={href({ periode: p })}
                  scroll={false}
                  aria-current={range.period === p ? 'true' : undefined}
                  className={`tag ${range.period === p ? 'tag-ok' : 'hover:border-ink-muted'}`}
                >
                  {periodName[p]}
                </Link>
              ))}
            </nav>
          )}
          {isManager && (
            <form method="get" action={base} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="periode" value="rentang" />
              <label className="small">
                Dari
                <input type="date" name="dari" className="field w-44" defaultValue={range.from} max={today} required />
              </label>
              <label className="small">
                Sampai
                <input type="date" name="sampai" className="field w-44" defaultValue={range.to} max={today} required />
              </label>
              <button className={`btn ${range.period === 'rentang' ? 'btn-primary' : ''}`}>Tampilkan Rentang</button>
            </form>
          )}

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <Stat label="Penjualan Bersih" value={formatRupiah(data.current.net)}>
              <Change current={data.current.net} previous={data.previous.net} />
            </Stat>
            <Stat label="Transaksi" value={data.current.receipts.toLocaleString('id-ID')}>
              <Change current={data.current.receipts} previous={data.previous.receipts} />
            </Stat>
            <Stat label="Rata-rata per Transaksi" value={formatRupiah(average(data.current.net, data.current.receipts))}>
              <Change current={average(data.current.net, data.current.receipts)} previous={average(data.previous.net, data.previous.receipts)} />
            </Stat>
            <Stat label="Diskon & Compliment" value={formatRupiah(data.current.discount + data.current.compliment)}>
              <p className="small mt-1 text-ink-muted">
                Diskon {formatRupiah(data.current.discount)} · Compliment {formatRupiah(data.current.compliment)}
              </p>
            </Stat>
            <Stat label="Void & Refund" value={formatRupiah(data.current.refund)}>
              <p className="small mt-1 text-ink-muted">{data.current.voids.toLocaleString('id-ID')} void</p>
            </Stat>
          </div>
          <p className="small text-ink-muted">
            Penjualan Bersih dihitung sesudah diskon dan void, sebelum service dan pajak. Total dengan service dan pajak{' '}
            {formatRupiah(data.current.total)}. Pembanding: {single ? 'hari sebelumnya' : `${dayCount(range.from, range.to)} hari sebelumnya`}.
          </p>

          <div className="rounded-lg border border-line bg-surface-200 p-4">
            <h3 className="heading mb-4">{single ? 'Penjualan Bersih per Jam' : 'Penjualan Bersih per Hari'}</h3>
            {data.current.receipts === 0 && data.current.net === 0 ? (
              <p className="small py-12 text-center text-ink-muted">Belum ada penjualan pada periode ini.</p>
            ) : (
              <SalesChart bars={bars} caption={`Penjualan bersih ${rangeLabel}`} labelEvery={labelEvery} />
            )}
          </div>

          {/* Rincian periode yang sama. Kanal hanya tampil bila dipakai. Kosong bila database belum diperbarui. */}
          {data.breakdown && (
            <div className="grid gap-4 md:grid-cols-2">
              <BreakdownList
                title="Metode Bayar"
                note="Uang diterima, sesudah refund."
                rows={data.breakdown.by_method.map(m => ({
                  key: `${m.kind}-${m.name}`,
                  label: m.name,
                  value: m.amount,
                  // Jenis metode hanya ditulis bila berbeda dari namanya.
                  detail: paymentKindName[m.kind as PaymentKind] === m.name ? undefined : paymentKindName[m.kind as PaymentKind],
                }))}
              />
              <BreakdownList
                title="Kategori"
                note="Nilai menu sesudah void, sebelum diskon pesanan."
                rows={data.breakdown.by_category.map(c => ({ key: c.name, label: c.name, value: c.value, detail: `${c.qty} porsi` }))}
              />
              <BreakdownList
                title="Jenis Pesanan"
                rows={data.breakdown.by_order_type.map(t => ({
                  key: t.order_type,
                  label: orderTypeName[t.order_type as OrderType] ?? t.order_type,
                  value: t.net,
                  detail: `${t.receipts} transaksi`,
                }))}
              />
              {(data.breakdown.channels_active || data.breakdown.by_channel.length > 0) && (
                <BreakdownList
                  title="Kanal"
                  rows={data.breakdown.by_channel.map(c => ({
                    key: c.name,
                    label: c.name,
                    value: c.net,
                    detail: `${c.receipts} transaksi`,
                    icon: <ChannelLogo logo={c.logo} name={c.name} size={20} />,
                  }))}
                />
              )}
            </div>
          )}
        </section>
      )}

      {isManager && (
        <div className="grid gap-6 lg:grid-cols-[1fr_360px] lg:items-start">
          <section className="space-y-3">
            <h2 className="heading">Outlet</h2>
            <ul className="divide-y divide-line rounded-lg border border-line bg-surface-200">
              {list.map(o => (
                <li key={o.id}>
                  <Link
                    href={`${base}/outlet/${o.id}`}
                    className={`flex h-14 items-center gap-3 px-4 hover:bg-surface-100 ${o.active ? '' : 'text-ink-muted'}`}
                  >
                    <span className="w-16 font-mono">{o.code}</span>
                    <span className="flex-1 truncate font-semibold">{o.name}</span>
                    <span className={o.active ? 'tag tag-ok' : 'tag'}>{o.active ? 'Aktif' : 'Nonaktif'}</span>
                    <ChevronRight className="size-4 text-ink-muted" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="heading">Langganan</h2>
            <ul className="divide-y divide-line rounded-lg border border-line bg-surface-200">
              {(subscriptions.data ?? []).map(sub => {
                const active = !sub.active_until || sub.active_until >= today
                return (
                  <li key={sub.product} className="flex items-center gap-3 px-4 py-3">
                    <div className="flex-1">
                      <p className="font-semibold">{productName[sub.product] ?? sub.product}</p>
                      <p className="small text-ink-muted">
                        {sub.active_until ? `Berlaku sampai ${dateFormat.format(new Date(sub.active_until))}` : 'Tanpa Batas Waktu'}
                      </p>
                    </div>
                    <span className={active ? 'tag tag-ok' : 'tag text-error'}>{active ? 'Aktif' : 'Berakhir'}</span>
                  </li>
                )
              })}
              {!subscriptions.data?.length && <li className="small px-4 py-3 text-ink-muted">Belum ada langganan.</li>}
            </ul>
          </section>
        </div>
      )}
    </div>
  )
}
