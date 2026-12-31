import { ArrowDownRight, ArrowUpRight, ChevronRight, Info } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { ModuleTiles } from '@/components/app-shell'
import { BreakdownList } from '@/components/breakdown-list'
import { ChannelLogo } from '@/components/channel-logo'
import { CountUp } from '@/components/count-up'
import { MenuEngineeringCard } from '@/components/menu-engineering-card'
import { MenuRanking } from '@/components/menu-ranking'
import { PeriodPicker } from '@/components/period-picker'
import { SalesChart, type ChartBar } from '@/components/sales-chart'
import { SalesStatement } from '@/components/sales-statement'
import { change, dayCount, formatHour, formatShortDate, outletSales, resolvePeriod, todayIn, type DashboardData } from '@/lib/dashboard'
import { formatRupiah } from '@/lib/menu'
import { hasCosts, type SoldMenu } from '@/lib/menu-engineering'
import { businessDateAt } from '@/lib/outbox'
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
function Change({ current, previous, against }: { current: number; previous: number; against: string }) {
  const pct = change(current, previous)
  if (pct === null) return <p className="small mt-1 text-ink-muted">Tidak ada pembanding</p>
  const rounded = Math.round(pct)
  if (rounded === 0) return <p className="small mt-1 text-ink-muted">Sama dengan {against}</p>
  const up = rounded > 0
  const Icon = up ? ArrowUpRight : ArrowDownRight
  return (
    <p className="small mt-1 flex flex-wrap items-center gap-x-1">
      <span className={`inline-flex items-center gap-1 ${up ? 'text-brand-strong' : 'text-error'}`}>
        <Icon className="size-4" aria-hidden="true" />
        {up ? 'Naik' : 'Turun'} {Math.abs(rounded).toLocaleString('id-ID')}%
      </span>
      <span className="text-ink-muted">dari {against}</span>
    </p>
  )
}

function Stat({ label, value, children, wide = false }: { label: string; value: ReactNode; children?: ReactNode; wide?: boolean }) {
  // HP dan tablet: dua kolom; angka utama selebar dua kolom sampai layar lebar (tiga kolom).
  return (
    <div className={`stat min-w-0 ${wide ? 'col-span-2 xl:col-span-1' : ''}`}>
      <p className="caps">{label}</p>
      <p className="mt-2 font-mono text-[18px] leading-7 font-medium break-all sm:text-[24px] sm:leading-8">{value}</p>
      {children}
    </div>
  )
}

type CountSummary = { date: string; receipts: number; items: number; voids: number; top_menu: { name: string; qty: number }[] }

/** Ringkasan tanpa rupiah untuk akun tanpa Lihat Ringkasan Lengkap: jumlah hari ini di satu outlet. */
function CountSection({ count, outlet }: { count: CountSummary; outlet: OutletRow }) {
  const empty = count.receipts === 0 && count.voids === 0
  return (
    <section className="space-y-4" aria-labelledby="ringkasan-penjualan">
      <div>
        <h2 id="ringkasan-penjualan" className="heading">
          Penjualan Hari Ini
        </h2>
        <p className="small text-ink-muted">
          {formatBusinessDate(count.date)} · {outlet.code} {outlet.name}
        </p>
      </div>
      {empty ? (
        <div className="rounded-lg border border-line bg-surface-200 px-4 py-8 text-center">
          <p className="font-semibold">Belum ada penjualan hari ini</p>
          <p className="small mx-auto mt-1 max-w-md text-ink-muted">Transaksi dari POS akan muncul di sini setelah dibayar.</p>
          <Link href="/kasir" className="btn btn-primary mt-4">
            Buka POS
          </Link>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
            <Stat label="Transaksi" value={<CountUp value={count.receipts} />} />
            <Stat label="Porsi Terjual" value={<CountUp value={count.items} />} />
            <Stat label="Void" value={<CountUp value={count.voids} />} />
          </div>
          <ModuleTiles />
          <div className="grid gap-4 md:grid-cols-2">
            <MenuRanking title="Menu Terlaris" note="Urut porsi terjual." menus={count.top_menu} />
          </div>
        </>
      )}
    </section>
  )
}

type Search = { periode?: string; dari?: string; sampai?: string }
type OutletRow = {
  id: string
  code: string
  name: string
  active: boolean
  timezone: string
  day_cutoff_minutes: number
}

/** Outlet Sales (dulu Ringkasan, alamat tetap): penjualan (angka utama dan grafik), lalu outlet dan langganan untuk pemilik dan manager. */
export default async function OverviewPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const { id } = await params
  const search = await searchParams
  const { supabase, user } = await requireUser()
  const [business, outlets, me, subscriptions, canView, canFull, chosen] = await Promise.all([
    supabase.from('businesses').select('name').eq('id', id).maybeSingle(),
    supabase
      .from('outlets')
      .select('id, code, name, active, timezone, day_cutoff_minutes')
      .eq('business_id', id)
      .order('active', { ascending: false })
      .order('code'),
    supabase.from('memberships').select('role, active').eq('business_id', id).eq('user_id', user.id).maybeSingle(),
    supabase.from('subscriptions').select('product, active_until').eq('business_id', id),
    supabase.rpc('can_i', {
      target_business: id,
      target_permission: 'view_sales',
    }),
    supabase.rpc('can_i', { target_business: id, target_permission: 'view_revenue' }),
    chosenOutlet(id),
  ])
  if (!business.data) notFound()
  if (outlets.error) throw new Error('Data tidak bisa dimuat')

  const role = me.data?.active ? (me.data.role as Role) : null
  const isManager = role === 'owner' || role === 'manager'
  // Ringkasan lengkap (rupiah, Semua Outlet, periode) untuk pemegang Lihat Ringkasan Lengkap; selain itu
  // hanya jumlah transaksi dan porsi hari ini di satu outlet. Database menolak hal yang sama.
  const full = canFull.data === true
  const base = `/usaha/${id}`
  const list = outlets.data as OutletRow[]
  const outlet = list.find(o => o.id === chosen) ?? (full ? undefined : list[0])
  const today = todayIn(outlet?.timezone ?? list[0]?.timezone ?? 'Asia/Jakarta')
  const range = full ? resolvePeriod(search.periode, today, search.dari, search.sampai) : resolvePeriod('hari-ini', today)

  const counts =
    !full && canView.data === true && outlet ? await supabase.rpc('sales_count_summary', { target_business: id, target_outlet: outlet.id }) : null
  if (counts?.error) throw new Error('Ringkasan tidak bisa dimuat')
  const count = counts?.data as CountSummary | undefined

  const dash =
    full && list.length > 0
      ? await supabase.rpc('sales_dashboard', {
          target_business: id,
          target_outlet: outlet?.id ?? null,
          from_date: range.from,
          to_date: range.to,
        })
      : null
  if (dash?.error) throw new Error('Ringkasan tidak bisa dimuat')

  // Hari bisnis yang masih terbuka padahal tanggalnya sudah lewat: penjualan sejak itu masuk ke tanggal lama.
  const scope = outlet ? [outlet] : list
  const openDays =
    canView.data === true && scope.length
      ? await supabase
          .from('business_days')
          .select('id, outlet_id, business_date')
          .is('closed_at', null)
          .in(
            'outlet_id',
            scope.map(o => o.id),
          )
      : null
  const now = new Date()
  const staleDays = (openDays?.data ?? []).flatMap(d => {
    const o = list.find(x => x.id === d.outlet_id)
    return o && (d.business_date as string) < businessDateAt(now, o.timezone, o.day_cutoff_minutes)
      ? [{ id: d.id as string, date: d.business_date as string, outlet: o }]
      : []
  })
  const data = dash?.data as DashboardData | undefined

  // Draf penerimaan barang lebih dari satu hari; aturan database membatasi ke yang boleh melihatnya.
  const draftReceipts = scope.length
    ? ((
        await supabase
          .from('goods_receipts')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'draft')
          .lt('created_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
          .in('outlet_id', scope.map(o => o.id))
      ).count ?? 0)
    : 0

  // Menu Engineering (tahap I4): satu outlet, Inventory aktif, dan sudah ada HPP. Mode Sederhana tidak punya HPP, jadi kartunya tidak tampil.
  const inventoryActive = (subscriptions.data ?? []).some(
    sub => sub.product === 'purchasing_inventory' && (!sub.active_until || sub.active_until >= today),
  )
  const engineering =
    full && inventoryActive && outlet && data
      ? await supabase.rpc('menu_engineering', { target_business: id, target_outlet: outlet.id, from_date: range.from, to_date: range.to })
      : null
  const engineeringRows = ((engineering?.data as { menus: SoldMenu[] } | null)?.menus ?? []) as SoldMenu[]

  const now_ = data ? outletSales(data.current) : null
  const before = data ? outletSales(data.previous) : null
  const single = range.from === range.to
  // Satu keadaan kosong menggantikan kartu, grafik, dan rincian yang semuanya nol.
  const empty = !!data && data.current.receipts === 0 && data.current.net === 0 && data.current.voids === 0
  // Hari Ini yang masih berjalan dibanding kemarin sampai jam yang sama.
  const timezone = outlet?.timezone ?? list[0]?.timezone ?? 'Asia/Jakarta'
  const untilTime = data?.previous_until
    ? new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: timezone }).format(new Date(data.previous_until))
    : null
  const against = untilTime ? `kemarin pukul ${untilTime}` : single ? 'hari sebelumnya' : 'periode sebelumnya'
  const rangeLabel = single ? formatBusinessDate(range.from) : `${formatBusinessDate(range.from)} – ${formatBusinessDate(range.to)}`
  const bars: ChartBar[] = !data
    ? []
    : single
      ? data.by_hour.map(h => ({
          key: String(h.hour),
          label: formatHour(h.hour).slice(0, 2),
          title: `${formatHour(h.hour)}–${formatHour((h.hour + 1) % 24)}`,
          value: h.revenue ?? h.net,
          receipts: h.receipts,
        }))
      : data.by_day.map(d => {
          // Database mengirim tanggal sebagai '2026-12-09T00:00:00'; cukup bagian tanggalnya.
          const date = d.date.slice(0, 10)
          return {
            key: date,
            label: formatShortDate(date),
            title: formatBusinessDate(date),
            value: d.revenue ?? d.net,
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

      {!data && !count && <ModuleTiles />}

      {count && outlet && <CountSection count={count} outlet={outlet} />}

      {draftReceipts > 0 && (
        <p role="status" className="small rounded-md border border-amber/40 bg-amber/10 p-3">
          {draftReceipts} penerimaan barang masih Draf lebih dari sehari, jadi stoknya belum masuk.{' '}
          <Link href={`${base}/pembelian/penerimaan`} className="font-semibold text-brand">
            Lihat Penerimaan
          </Link>
        </p>
      )}
      {staleDays.length > 0 && !empty && (
        <div role="status" className="space-y-2 rounded-lg border border-amber/40 bg-amber/10 px-3 py-3">
          {staleDays.map(d => (
            <p key={d.id} className="small">
              <span className="font-semibold">
                {scope.length > 1 ? `${d.outlet.code}: ` : ''}Hari bisnis {formatBusinessDate(d.date)} belum di-Settlement.
              </span>{' '}
              Penjualan sejak itu tercatat di tanggal tersebut, jadi tidak muncul di Hari Ini.
              {isManager && (
                <>
                  {' '}
                  <Link href={`${base}/settlement?outlet=${d.outlet.id}&hari=${d.id}`} className="font-semibold text-brand underline">
                    Buka Settlement
                  </Link>
                </>
              )}
            </p>
          ))}
        </div>
      )}

      {data && (
        <section className="space-y-4" aria-labelledby="ringkasan-penjualan">
          <div>
            <h2 id="ringkasan-penjualan" className="heading">
              Outlet Sales
            </h2>
            <p className="small text-ink-muted">
              {rangeLabel} · {outlet ? `${outlet.code} ${outlet.name}` : `Semua Outlet (${data.outlets})`}
            </p>
          </div>

          {/* Periode; outlet dipilih di header. */}
          {full && <PeriodPicker base={base} period={range.period} from={range.from} to={range.to} today={today} />}

          {data.unsettled && data.unsettled.receipts > 0 && (
            <p className="small flex items-start gap-2 rounded-lg border border-line bg-surface-200 px-3 py-2">
              <Info className="mt-0.5 size-4 shrink-0 text-ink-muted" aria-hidden="true" />
              <span>
                {data.unsettled.receipts.toLocaleString('id-ID')} struk dari {data.unsettled.days.toLocaleString('id-ID')} hari bisnis belum
                Settlement. Angkanya masih bisa berubah sampai hari bisnis ditutup.
              </span>
            </p>
          )}

          {empty ? (
            <div className="rounded-lg border border-line bg-surface-200 px-4 py-8 text-center">
              <p className="font-semibold">Belum ada penjualan {single ? 'pada tanggal ini' : 'pada periode ini'}</p>
              {staleDays.length > 0 ? (
                <>
                  <p className="small mx-auto mt-1 max-w-md text-ink-muted">
                    Penjualan terbaru tercatat di hari bisnis {formatBusinessDate(staleDays[0]!.date)} yang belum di-Settlement.
                  </p>
                  {isManager && (
                    <Link href={`${base}/settlement?outlet=${staleDays[0]!.outlet.id}&hari=${staleDays[0]!.id}`} className="btn btn-primary mt-4">
                      Buka Settlement
                    </Link>
                  )}
                </>
              ) : (
                <>
                  <p className="small mx-auto mt-1 max-w-md text-ink-muted">Transaksi dari POS akan muncul di sini setelah dibayar.</p>
                  <Link href="/kasir" className="btn btn-primary mt-4">
                    Buka POS
                  </Link>
                </>
              )}
            </div>
          ) : (
            <>
              {/* HP: Revenue selebar dua kolom, lalu Gross Sales dan Sales Collect; enam kartu lain genap dua kolom. */}
              <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-3">
                <Stat label="Revenue" value={<CountUp value={now_!.revenue} rupiah />} wide>
                  <Change current={now_!.revenue} previous={before!.revenue} against={against} />
                </Stat>
                <Stat label="Gross Sales" value={<CountUp value={now_!.grossSales} rupiah />}>
                  <Change current={now_!.grossSales} previous={before!.grossSales} against={against} />
                </Stat>
                <Stat label="Sales Collect" value={<CountUp value={now_!.salesCollect} rupiah />}>
                  <Change current={now_!.salesCollect} previous={before!.salesCollect} against={against} />
                </Stat>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-3">
                <Stat label="Transaksi" value={<CountUp value={data.current.receipts} />}>
                  <Change current={data.current.receipts} previous={data.previous.receipts} against={against} />
                </Stat>
                <Stat label="Rata-rata per Transaksi" value={<CountUp value={now_!.perTransaction} rupiah />}>
                  <Change current={now_!.perTransaction} previous={before!.perTransaction} against={against} />
                </Stat>
                <Stat label="Rata-rata per Pax" value={now_!.perPax === null ? '—' : <CountUp value={now_!.perPax} rupiah />}>
                  {now_!.perPax === null ? (
                    <p className="small mt-1 text-ink-muted">Belum ada pax tercatat</p>
                  ) : (
                    <p className="small mt-1 text-ink-muted">{(data.current.pax ?? 0).toLocaleString('id-ID')} pax</p>
                  )}
                </Stat>
                <Stat label="TPP" value={now_!.tpp === null ? '—' : now_!.tpp.toLocaleString('id-ID', { minimumFractionDigits: 2 })}>
                  <p className="small mt-1 text-ink-muted">Transaksi ÷ pax</p>
                </Stat>
                <Stat label="Diskon & Compliment" value={<CountUp value={data.current.discount + data.current.compliment} rupiah />}>
                  <p className="small mt-1 text-ink-muted">
                    Diskon {formatRupiah(data.current.discount)} · Compliment {formatRupiah(data.current.compliment)}
                  </p>
                </Stat>
                <Stat label="Void & Refund" value={<CountUp value={data.current.refund} rupiah />}>
                  <p className="small mt-1 text-ink-muted">{data.current.voids.toLocaleString('id-ID')} void</p>
                </Stat>
              </div>
              <p className="small text-ink-muted">
                Revenue: Sales Collect dikurangi pajak dan service. Sales Collect: Gross Sales dikurangi diskon, void, dan MDR perkiraan. Rata-rata
                dari Sales Collect; Rata-rata per Pax dan TPP hanya dari transaksi yang pax-nya tercatat. Pembanding:{' '}
                {untilTime ? `kemarin sampai pukul ${untilTime}` : single ? 'hari sebelumnya' : `${dayCount(range.from, range.to)} hari sebelumnya`}.
              </p>

              {/* HP: kotak modul di bawah angka penjualan. */}
              <ModuleTiles />

              <div className="rounded-lg border border-line bg-surface-200 p-4">
                <h3 className="heading mb-4">{single ? 'Revenue per Jam' : 'Revenue per Hari'}</h3>
                {data.current.receipts === 0 && data.current.net === 0 ? (
                  <p className="small py-12 text-center text-ink-muted">Belum ada penjualan pada periode ini.</p>
                ) : (
                  <SalesChart bars={bars} caption={`Revenue ${rangeLabel}`} labelEvery={labelEvery} />
                )}
              </div>

              {/* Kosong bila database belum diperbarui. */}
              {data.current.item_sales !== undefined && (
                <SalesStatement
                  current={data.current}
                  previous={data.previous}
                  previousLabel={untilTime ? `Kemarin s.d. ${untilTime}` : single ? 'Hari Sebelumnya' : 'Periode Sebelumnya'}
                />
              )}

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

              {/* Menu terlaris, paling sedikit terjual, dan tidak terjual. Kosong bila database belum diperbarui. */}
              {data.breakdown?.top_menu && (
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  <MenuRanking title="Menu Terlaris" note="Urut porsi terjual." menus={data.breakdown.top_menu} />
                  {data.breakdown.bottom_menu.length > 0 && (
                    <MenuRanking title="Paling Sedikit Terjual" note="Di luar lima menu terlaris." menus={data.breakdown.bottom_menu} />
                  )}
                  <section className="rounded-lg border border-line bg-surface-200 p-4">
                    <h3 className="heading">Tidak Terjual</h3>
                    {data.breakdown.unsold_count === 0 ? (
                      <p className="small py-6 text-center text-ink-muted">Semua menu yang dijual terjual pada periode ini.</p>
                    ) : (
                      <>
                        <p className="small text-ink-muted">
                          {data.breakdown.unsold_count.toLocaleString('id-ID')} menu dijual di outlet tetapi tidak terjual pada periode ini.
                        </p>
                        <ul className="mt-3 flex flex-wrap gap-2">
                          {data.breakdown.unsold.map(name => (
                            <li key={name} className="tag">
                              {name}
                            </li>
                          ))}
                          {data.breakdown.unsold_count > data.breakdown.unsold.length && (
                            <li className="small self-center text-ink-muted">
                              dan {(data.breakdown.unsold_count - data.breakdown.unsold.length).toLocaleString('id-ID')} lainnya
                            </li>
                          )}
                        </ul>
                      </>
                    )}
                  </section>
                </div>
              )}

              {engineering?.error && <p className="small text-ink-muted">Menu Engineering tidak bisa dimuat. Muat ulang halaman.</p>}
              {hasCosts(engineeringRows) && <MenuEngineeringCard rows={engineeringRows} periodLabel={rangeLabel} />}
            </>
          )}
          {empty && <ModuleTiles />}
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
