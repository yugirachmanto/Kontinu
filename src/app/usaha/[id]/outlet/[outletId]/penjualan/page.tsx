import Link from 'next/link'
import { BillDetail, SalesSummaryCard } from '@/components/bill-detail'
import { Drawer } from '@/components/overlay'
import { Select } from '@/components/select'
import { deviceNumber, formatTime } from '@/lib/devices'
import { formatRupiah } from '@/lib/menu'
import { billSelect, orderLabel, paymentLabel, received, summarize, toSaleBill } from '@/lib/sales-history'
import { formatBusinessDate } from '@/lib/shifts'
import { requireUser } from '@/lib/supabase/server'

const isUuid = (v: string | undefined): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)

/** Tab Penjualan: struk per hari bisnis, bisa disaring per shift. Hanya untuk yang punya izin Lihat Penjualan. */
export default async function OutletSalesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; outletId: string }>
  searchParams: Promise<{ hari?: string; shift?: string; struk?: string }>
}) {
  const { id, outletId } = await params
  const search = await searchParams
  const { supabase } = await requireUser()

  const [canView, outlet, days] = await Promise.all([
    supabase.rpc('can_i', { target_business: id, target_permission: 'view_sales' }),
    supabase.from('outlets').select('timezone').eq('id', outletId).maybeSingle(),
    supabase
      .from('business_days')
      .select('id, business_date, closed_at')
      .eq('outlet_id', outletId)
      .order('business_date', { ascending: false })
      .limit(60),
  ])
  if (outlet.error || !outlet.data || days.error) throw new Error('Data tidak bisa dimuat')

  if (canView.data !== true) {
    return (
      <p className="small max-w-3xl rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
        Anda tidak punya izin Lihat Penjualan. Izin ini diberikan pemilik usaha di halaman Izin.
      </p>
    )
  }

  const day = days.data.find(d => d.id === search.hari) ?? days.data[0]
  if (!day) {
    return (
      <p className="small max-w-3xl rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
        Belum ada penjualan. Penjualan dicatat dari perangkat kasir setelah shift dibuka.
      </p>
    )
  }

  const shiftId = isUuid(search.shift) ? search.shift : null
  let billQuery = supabase.from('bills').select(billSelect).eq('business_day_id', day.id).order('paid_at', { ascending: false }).limit(1000)
  if (shiftId) billQuery = billQuery.eq('orders.shift_id', shiftId)
  const [shifts, bills] = await Promise.all([
    supabase.from('shifts').select('id, number, closed_at, devices(number)').eq('business_day_id', day.id).order('number'),
    billQuery,
  ])
  if (shifts.error || bills.error) throw new Error('Data tidak bisa dimuat')

  const tz = outlet.data.timezone as string
  const all = bills.data.map(toSaleBill)
  const summary = summarize(all)
  const shiftNumber = new Map(shifts.data.map(s => [s.id as string, s.number as number]))
  const base = `/usaha/${id}/outlet/${outletId}/penjualan`
  const query = (extra: Record<string, string | null>) => {
    const p = new URLSearchParams({ hari: day.id })
    if (shiftId) p.set('shift', shiftId)
    for (const [k, v] of Object.entries(extra)) {
      if (v) p.set(k, v)
      else p.delete(k)
    }
    return `${base}?${p}`
  }
  const listHref = query({})
  const open = isUuid(search.struk) ? all.find(b => b.id === search.struk) : undefined

  return (
    <div className="space-y-6">
      <form method="get" action={base} className="flex max-w-md items-end gap-2">
        <div className="flex-1">
          <Select
            label="Hari Bisnis"
            name="hari"
            defaultValue={day.id}
            options={days.data.map(d => ({
              value: d.id as string,
              label: formatBusinessDate(d.business_date as string),
              hint: d.closed_at ? undefined : 'Masih terbuka',
            }))}
          />
        </div>
        <button className="btn">Tampilkan</button>
      </form>

      {shifts.data.length > 0 && (
        <nav aria-label="Saring per shift" className="flex flex-wrap items-center gap-2">
          <span className="small text-ink-muted">Shift:</span>
          <Link
            href={`${base}?hari=${day.id}`}
            scroll={false}
            aria-current={!shiftId ? 'true' : undefined}
            className={`tag ${!shiftId ? 'tag-ok' : 'hover:border-ink-muted'}`}
          >
            Semua Shift
          </Link>
          {shifts.data.map(s => {
            const device = (s.devices as unknown as { number: number } | null)?.number ?? 0
            return (
              <Link
                key={s.id}
                href={`${base}?hari=${day.id}&shift=${s.id}`}
                scroll={false}
                aria-current={shiftId === s.id ? 'true' : undefined}
                className={`tag ${shiftId === s.id ? 'tag-ok' : 'hover:border-ink-muted'}`}
              >
                Shift {s.number} · {deviceNumber(device)}
                {!s.closed_at && ' · Terbuka'}
              </Link>
            )
          })}
        </nav>
      )}

      <div className="max-w-3xl">
        <SalesSummaryCard summary={summary} />
      </div>

      <div className="rounded-md border border-line bg-surface-200">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">No. Struk</th>
              <th scope="col">Jam</th>
              <th scope="col">Shift</th>
              <th scope="col">Jenis Pesanan</th>
              <th scope="col">Pembayaran</th>
              <th scope="col" className="text-right">Diterima</th>
            </tr>
          </thead>
          <tbody>
            {all.map(bill => (
              <tr key={bill.id}>
                <td className="whitespace-nowrap">
                  <Link href={query({ struk: bill.id })} scroll={false} className="font-mono font-semibold hover:underline">
                    {bill.number}
                  </Link>
                </td>
                <td className="font-mono">{formatTime(bill.paid_at, tz)}</td>
                <td>{shiftNumber.get(bill.shift_id) ?? '—'}</td>
                <td>{orderLabel(bill)}</td>
                <td>{paymentLabel(bill)}</td>
                <td className="text-right font-mono">{formatRupiah(received(bill))}</td>
              </tr>
            ))}
            {all.length === 0 && (
              <tr>
                <td colSpan={6} className="small py-6 text-center text-ink-muted">
                  Belum ada struk {shiftId ? 'di shift ini' : 'di hari bisnis ini'}.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {open && (
        <Drawer title={`Struk ${open.number}`} closeHref={listHref}>
          <BillDetail bill={open} timezone={tz} />
        </Drawer>
      )}
    </div>
  )
}
