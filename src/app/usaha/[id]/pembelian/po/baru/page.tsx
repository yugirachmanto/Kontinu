import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { todayIn } from '@/lib/dashboard'
import { formatQty } from '@/lib/stock'
import { requireInventory } from '@/lib/supabase/inventory'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'
import { itemChoices } from '../../data'
import { OutletLinks } from '../../outlet-links'
import { OrderForm, type QueueLine } from './order-form'
import type { AveragePrice, LastPrice } from './price-hint'

interface OpenLine {
  line_id: string
  request_number: string
  need_date: string | null
  item_id: string
  uom_id: string
  factor: number
  qty: number
  note: string | null
  ordered_stock_qty: number
}

export default async function NewOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ outlet?: string }> }) {
  const { id } = await params
  const { supabase } = await requireUser()
  await requireInventory(supabase, id)
  const [can, outlets, chosen] = await Promise.all([
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_purchasing' }),
    supabase.from('outlets').select('id, code, name, timezone').eq('business_id', id).eq('active', true).order('code'),
    chosenOutlet(id),
  ])
  if (can.data !== true) notFound()
  if (outlets.error) throw new Error('Data tidak bisa dimuat')
  const wanted = (await searchParams).outlet ?? chosen ?? (outlets.data.length === 1 ? outlets.data[0]!.id : null)
  const outlet = outlets.data.find(o => o.id === wanted)
  const base = `/usaha/${id}/pembelian/po`
  const back = (
    <Link href={base} className="small inline-flex items-center gap-1 font-semibold text-brand">
      <ArrowLeft className="size-4" />
      Purchase Order
    </Link>
  )
  if (!outlet) {
    return (
      <div className="space-y-6">
        {back}
        <PageTitle title="Buat PO">Pilih outlet tujuan pengiriman.</PageTitle>
        <OutletLinks outlets={outlets.data} href={o => `${base}/baru?outlet=${o}`} />
      </div>
    )
  }

  const [open, vendors, items, history] = await Promise.all([
    supabase.rpc('open_request_lines', { target_outlet: outlet.id }),
    supabase.from('vendors').select('id, name').eq('business_id', id).eq('active', true).order('name'),
    itemChoices(supabase, id, outlet.id),
    // Harga PO terakhir per item dan satuan, sebagai isian awal dan saran harga.
    supabase
      .from('purchase_order_lines')
      .select('item_id, uom_id, price, purchase_orders!inner(outlet_id, status, created_at, vendor_id, prices_include_tax)')
      .eq('business_id', id)
      .eq('purchase_orders.outlet_id', outlet.id)
      .neq('purchase_orders.status', 'cancelled')
      .limit(1000),
  ])
  if (open.error || vendors.error) throw new Error('Data tidak bisa dimuat')
  // Gagal memuat saran tidak menghalangi membuat PO.
  const hints = await supabase.rpc('purchase_price_hints', { target_outlet: outlet.id, item_ids: [...new Set((open.data as OpenLine[]).map(l => l.item_id))] })
  const averages = new Map<string, Record<string, AveragePrice>>()
  for (const row of (hints.data ?? []) as { item_id: string; uom_id: string; price: number; initial: boolean }[]) {
    const entry = averages.get(row.item_id) ?? {}
    entry[row.uom_id] = { price: Number(row.price), initial: row.initial }
    averages.set(row.item_id, entry)
  }
  const vendorName = new Map(vendors.data.map(v => [v.id, v.name]))
  const prices = new Map<string, Record<string, LastPrice>>()
  const newest = [...(history.data ?? [])].sort((a, b) => {
    const at = (row: typeof a) => String((row.purchase_orders as unknown as { created_at: string }).created_at)
    return at(b).localeCompare(at(a))
  })
  for (const row of newest) {
    const entry = prices.get(row.item_id) ?? {}
    const po = row.purchase_orders as unknown as { created_at: string; vendor_id: string; prices_include_tax: boolean }
    entry[row.uom_id] ??= {
      price: Number(row.price),
      vendor: vendorName.get(po.vendor_id) ?? null,
      date: todayIn(outlet.timezone, new Date(po.created_at)),
      includeTax: po.prices_include_tax,
    }
    prices.set(row.item_id, entry)
  }
  const itemById = new Map(items.map(i => [i.id, i]))
  const queue: QueueLine[] = (open.data as OpenLine[]).map(l => {
    const item = itemById.get(l.item_id)
    const uoms = item?.uoms ?? [{ value: l.uom_id, label: '?' }]
    const remaining = Math.round((Number(l.qty) - Number(l.ordered_stock_qty) / Number(l.factor)) * 10000) / 10000
    return {
      id: l.line_id,
      request: l.request_number,
      needDate: l.need_date,
      name: item?.label ?? 'Item nonaktif',
      note: l.note,
      requested: `${formatQty(remaining)} ${uoms.find(u => u.value === l.uom_id)?.label ?? ''}`,
      uoms,
      uom: l.uom_id,
      qty: String(remaining).replace('.', ','),
      prices: prices.get(l.item_id) ?? {},
      averages: averages.get(l.item_id) ?? {},
    }
  })

  return (
    <div className="space-y-6">
      {back}
      <PageTitle title="Buat PO">Barang dari Store Request {outlet.name} yang disetujui dan belum dipesan. Satu PO untuk satu vendor.</PageTitle>
      {queue.length === 0 ? (
        <p className="small text-ink-muted">Tidak ada barang yang menunggu dipesan.</p>
      ) : vendors.data.length === 0 ? (
        <p className="small text-ink-muted">
          Belum ada vendor aktif.{' '}
          <Link href={`/usaha/${id}/pembelian/vendor?panel=tambah`} className="font-semibold text-brand">
            Tambah Vendor
          </Link>
        </p>
      ) : (
        <OrderForm business={id} outlet={outlet.id} vendors={vendors.data.map(v => ({ value: v.id, label: v.name }))} queue={queue} />
      )}
    </div>
  )
}
