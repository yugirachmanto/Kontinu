import Link from 'next/link'
import { BillDetail, SalesSummaryCard } from '@/components/bill-detail'
import { OutletPicker, pickOutlet, type PickerOutlet } from '@/components/outlet-picker'
import { Drawer } from '@/components/overlay'
import { Select } from '@/components/select'
import { deviceNumber, formatTime } from '@/lib/devices'
import { formatRupiah } from '@/lib/menu'
import { billSelect, hasCompliment, hasDiscount, orderLabel, paymentLabel, received, summarize, toSaleBill } from '@/lib/sales-history'
import { formatBusinessDate } from '@/lib/shifts'
import { requireUser } from '@/lib/supabase/server'

const isUuid = (v: string | undefined): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)

/** Penjualan: struk per outlet dan hari bisnis, bisa disaring per shift. Hanya untuk yang punya izin Lihat Penjualan. */
export default async function SalesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ outlet?: string; hari?: string; shift?: string; struk?: string }>
}) {
  const { id } = await params
  const search = await searchParams
  const { supabase } = await requireUser()
  const base = `/usaha/${id}/penjualan`
  const heading = (
    <div>
      <h1 className="title">Penjualan</h1>
      <p className="small mt-1 text-ink-muted">Struk yang sudah dibayar per outlet dan hari bisnis, dengan ringkasan per metode bayar.</p>
    </div>
  )
  const note = (text: string) => (
    <div className="space-y-6">
      {heading}
      <p className="small max-w-3xl rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">{text}</p>
    </div>
  )

  const [canView, outlets] = await Promise.all([
    supabase.rpc('can_i', { target_business: id, target_permission: 'view_sales' }),
    supabase.from('outlets').select('id, code, name, active, timezone').eq('business_id', id).order('active', { ascending: false }).order('code'),
  ])
  if (outlets.error) throw new Error('Data tidak bisa dimuat')
  if (canView.data !== true) return note('Anda tidak punya izin Lihat Penjualan. Izin ini diberikan pemilik usaha di halaman Izin.')
  const outlet = pickOutlet(outlets.data as (PickerOutlet & { timezone: string })[], search.outlet)
  if (!outlet) return note('Anda belum punya akses ke outlet mana pun.')
  const outletId = outlet.id
  const picker = <OutletPicker outlets={outlets.data as PickerOutlet[]} current={outletId} base={base} />

  const days = await supabase
    .from('business_days')
    .select('id, business_date, closed_at')
    .eq('outlet_id', outletId)
    .order('business_date', { ascending: false })
    .limit(60)
  if (days.error) throw new Error('Data tidak bisa dimuat')

  const day = days.data.find(d => d.id === search.hari) ?? days.data[0]
  if (!day) {
    return (
      <div className="space-y-6">
        {heading}
        {picker}
        <p className="small max-w-3xl rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Belum ada penjualan di outlet ini. Penjualan dicatat dari perangkat kasir setelah shift dibuka.
        </p>
      </div>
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

  const tz = outlet.timezone
  const all = bills.data.map(toSaleBill)
  const summary = summarize(all)
  const shiftNumber = new Map(shifts.data.map(s => [s.id as string, s.number as number]))
  const query = (extra: Record<string, string | null>) => {
    const p = new URLSearchParams({ outlet: outletId, hari: day.id })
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
      {heading}
      {picker}
      <form method="get" action={base} className="flex max-w-md items-end gap-2">
        <input type="hidden" name="outlet" value={outletId} />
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
            href={`${base}?outlet=${outletId}&hari=${day.id}`}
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
                href={`${base}?outlet=${outletId}&hari=${day.id}&shift=${s.id}`}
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
                  {(bill.offline || bill.price_mismatch || bill.approval_issue || hasDiscount(bill) || hasCompliment(bill)) && (
                    <span className="mt-1 flex flex-wrap gap-1">
                      {bill.offline && <span className="tag">Offline</span>}
                      {bill.price_mismatch && <span className="tag border-error text-error">Selisih Harga</span>}
                      {bill.approval_issue && <span className="tag border-error text-error">Persetujuan Perlu Dicek</span>}
                      {hasDiscount(bill) && <span className="tag">Diskon</span>}
                      {hasCompliment(bill) && <span className="tag">Compliment</span>}
                    </span>
                  )}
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
