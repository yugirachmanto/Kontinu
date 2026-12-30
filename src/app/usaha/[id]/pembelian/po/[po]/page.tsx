import { ArrowLeft, MessageCircle, Printer } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { orderMessage, orderStatusLabel, rupiah, whatsappLink, type OrderStatus } from '@/lib/purchasing'
import { formatQty } from '@/lib/stock'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'
import { loadOrder, memberNames } from '../../data'
import { OrderActions } from './actions-panel'

export default async function OrderPage({ params }: { params: Promise<{ id: string; po: string }> }) {
  const { id, po } = await params
  const { supabase, user } = await requireUser()
  await requireInventory(supabase, id)
  const order = await loadOrder(supabase, id, po)
  if (!order) notFound()
  const [buy, me, names] = await Promise.all([
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_purchasing' }),
    supabase.from('memberships').select('role, active').eq('business_id', id).eq('user_id', user.id).maybeSingle(),
    memberNames(supabase, [order.created_by, order.approved_by]),
  ])
  const canBuy = buy.data === true
  const isOwner = me.data?.role === 'owner' && me.data.active
  const status = order.status as OrderStatus
  const sendable = status === 'open' || status === 'sent'
  const message = orderMessage({
    number: order.number,
    business: order.business,
    outlet: order.outlet,
    vendor: order.vendor.contact_name ?? order.vendor.name,
    needDate: order.need_date,
    note: order.note,
    lines: order.lines,
  })

  return (
    <div className="space-y-6">
      <Link href={`/usaha/${id}/pembelian/po`} className="small inline-flex items-center gap-1 font-semibold text-brand">
        <ArrowLeft className="size-4" />
        Purchase Order
      </Link>
      <PageTitle title={order.number}>
        {order.vendor.name} · {order.outlet} · {orderStatusLabel[status]} · dibuat oleh {names.get(order.created_by) ?? '—'}
        {order.approved_by && ` · disetujui oleh ${names.get(order.approved_by) ?? '—'}`}
      </PageTitle>
      {order.reason && <p className="small rounded-md border border-line bg-surface-200 px-4 py-3">Alasan: {order.reason}</p>}

      <div className="rounded-md border border-line bg-surface-200">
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
                <td className="font-semibold">{l.name}</td>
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
      </div>
      {order.note && <p className="small text-ink-muted">Catatan: {order.note}</p>}

      <div className="flex flex-wrap gap-2">
        {sendable && order.vendor.whatsapp && (
          <a href={whatsappLink(order.vendor.whatsapp, message)} target="_blank" rel="noreferrer" className="btn btn-primary">
            <MessageCircle className="size-4" />
            Kirim via WhatsApp
          </a>
        )}
        <Link href={`/cetak/po/${order.id}?usaha=${id}`} target="_blank" className="btn">
          <Printer className="size-4" />
          Cetak atau Unduh PDF
        </Link>
      </div>
      {sendable && !order.vendor.whatsapp && <p className="hint">Isi nomor WhatsApp vendor untuk mengirim dari sini.</p>}

      {canBuy && (
        <OrderActions
          business={id}
          order={order.id}
          approve={status === 'pending_approval' && !!isOwner}
          sent={status === 'open'}
          cancel={status !== 'cancelled'}
        />
      )}
    </div>
  )
}
