import Link from 'next/link'
import { BillDetail, SalesSummaryCard } from '@/components/bill-detail'
import { OutletPicker, pickOutlet, type PickerOutlet } from '@/components/outlet-picker'
import { Drawer } from '@/components/overlay'
import { PageTitle } from '@/components/page-title'
import { Select } from '@/components/select'
import { deviceNumber, formatTime } from '@/lib/devices'
import { formatRupiah } from '@/lib/menu'
import {
  billSelect,
  hasCompliment,
  hasDiscount,
  orderLabel,
  paymentLabel,
  received,
  refundedOf,
  sourceFromBill,
  summarize,
  toSaleBill,
  voidStatusName,
} from '@/lib/sales-history'
import { canVoidOn, dayState, dayStateName } from '@/lib/settlement'
import { formatBusinessDate } from '@/lib/shifts'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'
import { remaining } from '@/lib/void'
import { VoidForm } from './void-form'

const isUuid = (v: string | undefined): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)

/** Penjualan: struk per outlet dan hari bisnis, bisa disaring per shift. Hanya untuk yang punya izin Lihat Penjualan. */
export default async function SalesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{
    outlet?: string
    hari?: string
    shift?: string
    struk?: string
    void?: string
  }>
}) {
  const { id } = await params
  const search = await searchParams
  const { supabase } = await requireUser()
  const chosen = await chosenOutlet(id)
  const base = `/usaha/${id}/penjualan`
  const heading = (
    <div>
      <PageTitle title="Penjualan">Struk yang sudah dibayar per outlet dan hari bisnis, dengan ringkasan per metode bayar.</PageTitle>
    </div>
  )
  const note = (text: string) => (
    <div className="space-y-6">
      {heading}
      <p className="small max-w-3xl rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">{text}</p>
    </div>
  )

  const [canView, canFull, outlets] = await Promise.all([
    supabase.rpc('can_i', {
      target_business: id,
      target_permission: 'view_sales',
    }),
    supabase.rpc('can_i', { target_business: id, target_permission: 'view_revenue' }),
    supabase.from('outlets').select('id, code, name, active, timezone').eq('business_id', id).order('active', { ascending: false }).order('code'),
  ])
  if (outlets.error) throw new Error('Data tidak bisa dimuat')
  if (canView.data !== true) return note('Anda tidak punya izin Lihat Penjualan. Izin ini diberikan pemilik usaha di halaman Izin.')
  const outlet = pickOutlet(outlets.data as (PickerOutlet & { timezone: string })[], chosen)
  if (!outlet) return note('Anda belum punya akses ke outlet mana pun.')
  const outletId = outlet.id
  const picker = <OutletPicker outlets={outlets.data as PickerOutlet[]} current={outletId} all={chosen === null} />

  const days = await supabase
    .from('business_days')
    .select('id, business_date, closed_at, reopened_at')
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
  const [shifts, bills, canVoid, cash, cashSetting] = await Promise.all([
    supabase.from('shifts').select('id, number, closed_at, devices(number)').eq('business_day_id', day.id).order('number'),
    billQuery,
    supabase.rpc('can_i', {
      target_business: id,
      target_permission: 'void_sale',
    }),
    supabase.from('payment_methods').select('id, name, kind').eq('business_id', id).eq('kind', 'cash').limit(1).maybeSingle(),
    supabase.from('charge_settings').select('cash_enabled').eq('outlet_id', outletId).maybeSingle(),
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
  const openSrc = open ? sourceFromBill(open) : null
  const voidable = !!openSrc && openSrc.lines.some(l => remaining(l) > 0)
  const billHref = open ? query({ struk: open.id }) : listHref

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
              hint: dayState(d) === 'settled' ? undefined : dayStateName[dayState(d)],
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

      {/* Total per hari hanya untuk pemegang Lihat Ringkasan Lengkap; struk tetap terlihat untuk pekerjaan kasir. */}
      {canFull.data === true && (
        <div className="max-w-3xl">
          <SalesSummaryCard summary={summary} />
        </div>
      )}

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
                  {(bill.offline || bill.price_mismatch || bill.approval_issue || bill.void_status !== 'none' || hasDiscount(bill) || hasCompliment(bill)) && (
                    <span className="mt-1 flex flex-wrap gap-1">
                      {bill.offline && <span className="tag">Offline</span>}
                      {bill.price_mismatch && <span className="tag border-error text-error">Selisih Harga</span>}
                      {bill.approval_issue && <span className="tag border-error text-error">Persetujuan Perlu Dicek</span>}
                      {bill.void_status !== 'none' && <span className="tag tag-warn">{voidStatusName[bill.void_status]}</span>}
                      {hasDiscount(bill) && <span className="tag">Diskon</span>}
                      {hasCompliment(bill) && <span className="tag">Compliment</span>}
                    </span>
                  )}
                </td>
                <td className="font-mono">{formatTime(bill.paid_at, tz)}</td>
                <td>{shiftNumber.get(bill.shift_id) ?? '—'}</td>
                <td>{orderLabel(bill)}</td>
                <td>{paymentLabel(bill)}</td>
                <td className="text-right font-mono">
                  {formatRupiah(received(bill) - refundedOf(bill))}
                  {refundedOf(bill) > 0 && <span className="small block text-ink-muted line-through">{formatRupiah(received(bill))}</span>}
                </td>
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
        <Drawer title={search.void === '1' && voidable ? `Void Struk ${open.number}` : `Struk ${open.number}`} closeHref={listHref}>
          {search.void === '1' && voidable && openSrc && canVoid.data === true && canVoidOn(day) ? (
            <VoidForm
              business={id}
              src={openSrc}
              cash={
                cash.data
                  ? {
                      method_id: cash.data.id as string,
                      name: cash.data.name as string,
                      kind: 'cash',
                    }
                  : null
              }
              cashEnabled={cashSetting.data?.cash_enabled !== false}
              back={billHref}
            />
          ) : (
            <div className="space-y-6">
              <BillDetail bill={open} timezone={tz} />
              {voidable && (
                <div className="space-y-2 border-t border-line pt-6">
                  <h3 className="font-semibold">Void</h3>
                  {!canVoidOn(day) ? (
                    <p className="small text-ink-muted">
                      Hari bisnis ini sudah di-Settlement. Void hanya bisa setelah hari ini dibuka ulang di halaman Settlement.
                    </p>
                  ) : canVoid.data !== true ? (
                    <p className="small text-ink-muted">Void perlu izin Void Penjualan. Izin ini diberikan pemilik usaha di halaman Izin.</p>
                  ) : (
                    <>
                      <p className="small text-ink-muted">Batalkan semua atau sebagian item struk ini dan catat uang yang dikembalikan.</p>
                      <Link href={query({ struk: open.id, void: '1' })} replace scroll={false} className="btn btn-danger">
                        Void Struk Ini
                      </Link>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </Drawer>
      )}
    </div>
  )
}
