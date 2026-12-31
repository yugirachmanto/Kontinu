import { notFound } from 'next/navigation'
import { formatDay, rupiah } from '@/lib/purchasing'
import { formatQty } from '@/lib/stock'
import { requireUser } from '@/lib/supabase/server'
import { loadOrder } from '../../../usaha/[id]/pembelian/data'
import { PrintButton } from './print-button'

/** Lembar PO untuk dicetak atau disimpan sebagai PDF dari dialog cetak peramban. */
export default async function PrintOrderPage({ params, searchParams }: { params: Promise<{ po: string }>; searchParams: Promise<{ usaha?: string }> }) {
  const { po } = await params
  const business = (await searchParams).usaha
  const { supabase } = await requireUser()
  if (!business) notFound()
  const order = await loadOrder(supabase, business, po)
  if (!order || order.status === 'pending_approval' || order.status === 'cancelled') notFound()

  // Tanggal PO dibuat, menurut jam outlet.
  const orderDay = new Intl.DateTimeFormat('en-CA', { timeZone: order.timezone }).format(new Date(order.created_at))

  return (
    <main className="mx-auto max-w-3xl space-y-6 p-6">
      <PrintButton />
      <header>
        <h1 className="title">Purchase Order</h1>
        <p className="font-mono">{order.number}</p>
      </header>
      <dl className="grid grid-cols-[9rem_1fr] gap-y-1">
        <dt>Tanggal PO</dt>
        <dd>{formatDay(orderDay)}</dd>
        <dt>Dari</dt>
        <dd>
          {order.business} ({order.outlet})
        </dd>
        <dt>Kepada</dt>
        <dd>{order.vendor.name}</dd>
        {order.need_date && (
          <>
            <dt>Dikirim Tanggal</dt>
            <dd>{formatDay(order.need_date)}</dd>
          </>
        )}
      </dl>
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Item</th>
            <th scope="col" className="text-right">
              Jumlah
            </th>
            <th scope="col" className="text-right">
              Harga
            </th>
            <th scope="col" className="text-right">
              Subtotal
            </th>
          </tr>
        </thead>
        <tbody>
          {order.lines.map(l => (
            <tr key={l.id}>
              <td>{l.name}</td>
              <td className="text-right font-mono">
                {formatQty(l.qty)} {l.uom}
              </td>
              <td className="text-right font-mono">{rupiah(l.price)}</td>
              <td className="text-right font-mono">{rupiah(Math.round(l.qty * l.price * 100) / 100)}</td>
            </tr>
          ))}
          <tr>
            <td className="font-semibold" colSpan={3}>
              Total
            </td>
            <td className="text-right font-mono font-semibold">{rupiah(order.total)}</td>
          </tr>
        </tbody>
      </table>
      {order.note && <p>Catatan: {order.note}</p>}
    </main>
  )
}
