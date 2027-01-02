import { ChevronRight } from 'lucide-react'
import Link from 'next/link'
import { todayIn } from '@/lib/dashboard'
import { cents, type Payables } from '@/lib/payments'
import { formatDay, rupiah } from '@/lib/purchasing'
import { formatQty } from '@/lib/stock'
import { chosenOutlet } from '@/lib/supabase/outlet'
import { requireUser } from '@/lib/supabase/server'
import type { ReceivableOrder } from './penerimaan/data'

export type Stage = 'permintaan' | 'po' | 'penerimaan' | 'invoice' | 'pembayaran'

interface Task {
  key: string
  title: string
  detail: string
  href: string
  action: string
  /** Lewat tanggal dibutuhkan atau jatuh tempo. */
  late?: boolean
}

const stages: { stage: Stage; label: string; caption: string }[] = [
  { stage: 'permintaan', label: 'Store Request', caption: 'perlu disetujui' },
  { stage: 'po', label: 'Purchase Order', caption: 'perlu diproses' },
  { stage: 'penerimaan', label: 'Penerimaan', caption: 'menunggu diterima' },
  { stage: 'invoice', label: 'Invoice', caption: 'perlu diverifikasi' },
  { stage: 'pembayaran', label: 'Pembayaran', caption: 'vendor belum lunas' },
]

const shown = 10

/**
 * Strip alur pembelian dengan jumlah yang menunggu di tiap tahap, dan daftar Perlu Tindakan untuk
 * tahap halaman ini. Tahap yang datanya tidak boleh dilihat pengguna tampil tanpa angka.
 */
export async function PurchaseFlow({ business, current, outlet }: { business: string; current: Stage; outlet?: string }) {
  const { supabase, user } = await requireUser()
  const [chosen, all, vendors, me, ...can] = await Promise.all([
    chosenOutlet(business),
    supabase.from('outlets').select('id, name, timezone').eq('business_id', business).eq('active', true).order('code'),
    supabase.from('vendors').select('id, name').eq('business_id', business),
    supabase.from('memberships').select('role, active').eq('business_id', business).eq('user_id', user.id).maybeSingle(),
    ...(['approve_request', 'manage_purchasing', 'receive_goods', 'verify_invoice', 'pay_vendor'] as const).map(p =>
      supabase.rpc('can_i', { target_business: business, target_permission: p }),
    ),
  ] as const)
  const [approve, buy, receive, verify, pay] = can.map(c => c.data === true)
  const isOwner = me.data?.role === 'owner' && me.data.active
  const wanted = outlet ?? chosen
  const outlets = (all.data ?? []).filter(o => !wanted || o.id === wanted)
  if (outlets.length === 0) return null
  const ids = outlets.map(o => o.id)
  const outletById = new Map(outlets.map(o => [o.id, o]))
  const vendorName = new Map((vendors.data ?? []).map(v => [v.id, v.name]))
  const base = `/usaha/${business}/pembelian`
  const at = (id: string) => (outlets.length > 1 ? ` · ${outletById.get(id)!.name}` : '')
  const today = (id: string) => todayIn(outletById.get(id)!.timezone)
  /** Panggil fungsi per outlet; null bila pengguna tidak boleh melihatnya. */
  const perOutlet = async <T,>(name: string): Promise<{ outlet: string; data: T }[] | null> => {
    const results = await Promise.all(ids.map(async id => ({ id, ...(await supabase.rpc(name, { target_outlet: id })) })))
    const ok = results.filter(r => !r.error)
    return ok.length === 0 ? null : ok.map(r => ({ outlet: r.id, data: r.data as T }))
  }

  const [requests, openLines, orders, receivable, drafts, unbilled, invoices, payables, items, uoms] = await Promise.all([
    supabase.from('store_requests').select('id, number, outlet_id, need_date').eq('business_id', business).in('outlet_id', ids).eq('status', 'submitted').order('created_at'),
    perOutlet<{ line_id: string; request_number: string; need_date: string | null; item_id: string; uom_id: string; factor: number; qty: number; ordered_stock_qty: number }[]>('open_request_lines'),
    supabase.from('purchase_orders').select('id, number, outlet_id, vendor_id, total').eq('business_id', business).in('outlet_id', ids).eq('status', 'pending_approval').order('created_at'),
    perOutlet<ReceivableOrder[]>('receivable_orders'),
    supabase.from('goods_receipts').select('id, number, outlet_id, vendor_id, order_id').eq('business_id', business).in('outlet_id', ids).eq('status', 'draft').order('created_at'),
    perOutlet<{ receipt_id: string; receipt_number: string; received_on: string; vendor_id: string }[]>('unbilled_receipt_lines'),
    supabase.from('purchase_invoices').select('id, number, outlet_id, vendor_id, total').eq('business_id', business).in('outlet_id', ids).eq('status', 'pending_approval').order('created_at'),
    perOutlet<Payables>('vendor_payables'),
    supabase.from('items').select('id, name').eq('business_id', business),
    supabase.from('uoms').select('id, name').eq('business_id', business),
  ])
  const itemName = new Map((items.data ?? []).map(i => [i.id, i.name]))
  const uomName = new Map((uoms.data ?? []).map(u => [u.id, u.name]))

  const queues: Record<Stage, Task[] | null> = {
    permintaan: requests.error
      ? null
      : requests.data.map(r => ({
          key: r.id,
          title: r.number,
          detail: `${r.need_date ? `dibutuhkan ${formatDay(r.need_date)}` : 'tanpa tanggal'}${at(r.outlet_id)}`,
          href: `${base}/permintaan/${r.id}`,
          action: approve ? 'Tinjau' : 'Lihat',
          late: !!r.need_date && r.need_date < today(r.outlet_id),
        })),
    po: openLines && [
      ...(orders.data ?? []).map(o => ({
        key: o.id,
        title: o.number,
        detail: `Menunggu persetujuan · ${vendorName.get(o.vendor_id)} · ${rupiah(o.total)}${at(o.outlet_id)}`,
        href: `${base}/po/${o.id}`,
        action: isOwner ? 'Tinjau' : 'Lihat',
      })),
      ...openLines.flatMap(({ outlet: id, data }) =>
        data.map(l => {
          const remaining = Math.round((Number(l.qty) - Number(l.ordered_stock_qty) / Number(l.factor)) * 10000) / 10000
          return {
            key: l.line_id,
            title: `${itemName.get(l.item_id) ?? 'Item nonaktif'} · ${formatQty(remaining)} ${uomName.get(l.uom_id) ?? ''}`,
            detail: `${l.request_number}${l.need_date ? ` · dibutuhkan ${formatDay(l.need_date)}` : ''}${at(id)}`,
            href: `${base}/po/baru?outlet=${id}`,
            action: 'Buat PO',
            late: !!l.need_date && l.need_date < today(id),
          }
        }),
      ),
    ],
    penerimaan: receivable && [
      ...(drafts.data ?? []).map(g => ({
        key: g.id,
        title: g.number,
        detail: `Draf · ${vendorName.get(g.vendor_id) ?? 'Tanpa vendor'}${at(g.outlet_id)}`,
        href: `${base}/penerimaan/${g.id}`,
        action: receive ? 'Lanjutkan' : 'Lihat',
      })),
      ...receivable.flatMap(({ outlet: id, data }) =>
        data
          .filter(o => !(drafts.data ?? []).some(g => g.order_id === o.id))
          .map(o => ({
            key: o.id,
            title: o.number,
            detail: `${o.vendor}${at(id)}`,
            href: receive ? `${base}/penerimaan/baru?outlet=${id}&po=${o.id}` : `${base}/po/${o.id}`,
            action: receive ? 'Terima Barang' : 'Lihat',
          })),
      ),
    ],
    invoice: unbilled && [
      ...(invoices.data ?? []).map(v => ({
        key: v.id,
        title: v.number,
        detail: `Menunggu persetujuan · ${vendorName.get(v.vendor_id)} · ${rupiah(v.total)}${at(v.outlet_id)}`,
        href: `${base}/invoice/${v.id}`,
        action: isOwner ? 'Tinjau' : 'Lihat',
      })),
      ...unbilled.flatMap(({ outlet: id, data }) =>
        [...new Map(data.map(l => [l.receipt_id, l])).values()].map(l => ({
          key: l.receipt_id,
          title: l.receipt_number,
          detail: `${vendorName.get(l.vendor_id)} · diterima ${formatDay(l.received_on)}${at(id)}`,
          href: verify ? `${base}/invoice/baru?outlet=${id}&vendor=${l.vendor_id}` : `${base}/penerimaan/${l.receipt_id}`,
          action: verify ? 'Verifikasi' : 'Lihat',
        })),
      ),
    ],
    pembayaran:
      payables &&
      payables.flatMap(({ outlet: id, data }) =>
        data.vendors.flatMap(v => {
          const open = data.invoices.filter(i => i.vendor_id === v.id)
          if (open.length === 0) return []
          const next = open.flatMap(i => (i.due_date ? [i.due_date] : [])).sort()[0]
          return [
            {
              key: `${id}-${v.id}`,
              title: v.name,
              detail: `${rupiah(cents(open.reduce((sum, i) => sum + i.payable - i.paid, 0)))}${next ? ` · jatuh tempo ${formatDay(next)}` : ''}${at(id)}`,
              href: pay ? `${base}/pembayaran/baru?outlet=${id}&vendor=${v.id}` : `${base}/pembayaran?outlet=${id}`,
              action: pay ? 'Bayar' : 'Lihat',
              late: !!next && next < data.today,
            },
          ]
        }),
      ),
  }
  const tasks = queues[current] ?? []

  return (
    <div className="space-y-4">
      <nav aria-label="Alur Pembelian" className="overflow-x-auto">
        <ol className="flex min-w-max items-stretch gap-1 sm:min-w-0">
          {stages.map(({ stage, label, caption }, index) => {
            const count = queues[stage]?.length
            return (
              <li key={stage} className="flex flex-1 items-center gap-1 sm:min-w-0">
                {index > 0 && <ChevronRight className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />}
                <Link
                  href={`${base}/${stage}`}
                  aria-current={stage === current ? 'page' : undefined}
                  className={`min-w-32 flex-1 self-stretch rounded-md border bg-surface-200 px-2 py-2 hover:bg-surface-100 sm:min-w-0 ${stage === current ? 'border-brand' : 'border-line'}`}
                >
                  <span className="small block font-semibold">{label}</span>
                  <span className="small block text-ink-muted">
                    <span className={`mr-1 font-mono text-base font-semibold ${count ? 'text-amber' : ''}`}>{count ?? '—'}</span>
                    {caption}
                  </span>
                </Link>
              </li>
            )
          })}
        </ol>
      </nav>
      {/* Halaman Pembayaran sudah menampilkan daftar hutangnya sendiri. */}
      {current !== 'pembayaran' && tasks.length > 0 && (current !== 'po' || buy || isOwner) && (
        <section className="space-y-2">
          <h2 className="heading">Perlu Tindakan</h2>
          <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
            {tasks.slice(0, shown).map(t => (
              <li key={t.key} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{t.title}</span>
                  <span className={`small ${t.late ? 'text-error' : 'text-ink-muted'}`}>
                    {t.detail}
                    {t.late && ' · sudah lewat'}
                  </span>
                </span>
                <Link href={t.href} className="btn">
                  {t.action}
                </Link>
              </li>
            ))}
          </ul>
          {tasks.length > shown && <p className="small text-ink-muted">dan {tasks.length - shown} lagi.</p>}
          <h2 className="heading pt-2">Semua Dokumen</h2>
        </section>
      )}
    </div>
  )
}
