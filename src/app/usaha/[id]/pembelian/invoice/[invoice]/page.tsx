import { ArrowLeft, Paperclip } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { formatDay, rupiah } from '@/lib/purchasing'
import { invoiceStatusLabel, PURCHASE_BUCKET, type InvoiceStatus } from '@/lib/receiving'
import { formatQty } from '@/lib/stock'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'
import { memberNames } from '../../data'
import { InvoiceActions } from './actions-panel'

export default async function InvoicePage({ params }: { params: Promise<{ id: string; invoice: string }> }) {
  const { id, invoice } = await params
  const { supabase } = await requireUser()
  await requireInventory(supabase, id)
  const found = await supabase
    .from('purchase_invoices')
    .select('id, number, outlet_id, vendor_id, status, invoice_date, due_date, prices_include_tax, tax, discount, freight, other_cost, total, payable, file_path, created_by, approved_by, cancel_reason')
    .eq('business_id', id)
    .eq('id', invoice)
    .maybeSingle()
  const v = found.data
  if (!v) notFound()
  const [lines, outlet, vendor, names, file, verify, approve] = await Promise.all([
    supabase
      .from('purchase_invoice_lines')
      .select('id, receipt_line_id, billed_qty, accepted_qty, price, over_tolerance, to_stock, to_variance')
      .eq('invoice_id', v.id),
    supabase.from('outlets').select('name').eq('id', v.outlet_id).maybeSingle(),
    supabase.from('vendors').select('name').eq('id', v.vendor_id).maybeSingle(),
    memberNames(supabase, [v.created_by, v.approved_by]),
    supabase.storage.from(PURCHASE_BUCKET).createSignedUrl(v.file_path, 600),
    supabase.rpc('can_i', { target_business: id, target_permission: 'verify_invoice' }),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_purchasing' }),
  ])
  if (lines.error) throw new Error('Data tidak bisa dimuat')
  const grLines = await supabase.from('goods_receipt_lines').select('id, receipt_id, item_id, uom_id').in('id', lines.data.map(l => l.receipt_line_id))
  if (grLines.error) throw new Error('Data tidak bisa dimuat')
  const [receipts, items, uoms] = await Promise.all([
    supabase.from('goods_receipts').select('id, number').in('id', grLines.data.map(l => l.receipt_id)),
    supabase.from('items').select('id, name').in('id', grLines.data.map(l => l.item_id)),
    supabase.from('uoms').select('id, name').eq('business_id', id),
  ])
  const status = v.status as InvoiceStatus
  // Hanya terisi bagi yang boleh membaca pembayaran (RLS).
  const paid = await supabase.from('vendor_payment_allocations').select('amount, vendor_payments!inner(status)').eq('invoice_id', v.id).eq('vendor_payments.status', 'posted')
  const paidTotal = (paid.data ?? []).reduce((total, a) => total + Number(a.amount), 0)
  const gr = new Map(grLines.data.map(l => [l.id, l]))
  const receiptNumber = new Map((receipts.data ?? []).map(r => [r.id, r.number as string]))
  const itemName = new Map((items.data ?? []).map(i => [i.id, i.name as string]))
  const uomName = new Map((uoms.data ?? []).map(u => [u.id, u.name as string]))
  const sum = (key: 'to_stock' | 'to_variance') => lines.data.reduce((total, l) => total + Number(l[key]), 0)
  const extra = [
    ['Diskon Nota', -Number(v.discount)],
    ['Ongkir', Number(v.freight)],
    ['Biaya Lain', Number(v.other_cost)],
    [v.prices_include_tax ? 'PPN (Sudah Termasuk)' : 'PPN', Number(v.tax)],
  ] as const

  return (
    <div className="space-y-6">
      <Link href={`/usaha/${id}/pembelian/invoice`} className="small inline-flex items-center gap-1 font-semibold text-brand">
        <ArrowLeft className="size-4" />
        Invoice Pembelian
      </Link>
      <PageTitle title={v.number}>
        {vendor.data?.name} · {outlet.data?.name} · {formatDay(v.invoice_date)}{v.due_date && ` · jatuh tempo ${formatDay(v.due_date)}`} · {invoiceStatusLabel[status]} · oleh {names.get(v.created_by) ?? '—'}
        {v.approved_by && ` · selisih disetujui ${names.get(v.approved_by) ?? '—'}`}
      </PageTitle>
      {v.cancel_reason && <p className="small rounded-md border border-line bg-surface-200 px-4 py-3">Alasan batal: {v.cancel_reason}</p>}
      {status === 'pending_approval' && (
        <p role="status" className="small rounded-md border border-amber/40 bg-amber/10 p-3">
          Harga melebihi toleransi. Verifikasi dan pembayaran ditahan sampai disetujui; stok dari GR tetap sudah masuk.
        </p>
      )}
      <div className="overflow-x-auto rounded-md border border-line bg-surface-200">
        <table className="data-table w-full">
          <thead>
            <tr>
              <th>Item</th>
              <th>GR</th>
              <th className="text-right">Ditagih</th>
              <th className="text-right">Diakui</th>
              <th className="text-right">Harga</th>
              <th className="text-right">Subtotal</th>
            </tr>
          </thead>
          <tbody>
            {lines.data.map(l => {
              const line = gr.get(l.receipt_line_id)
              return (
                <tr key={l.id}>
                  <td className="font-semibold">
                    {itemName.get(line?.item_id)}
                    {l.over_tolerance && <span className="tag tag-warn ml-2">Di Atas Toleransi</span>}
                  </td>
                  <td className="font-mono">{receiptNumber.get(line?.receipt_id)}</td>
                  <td className="text-right tabular-nums">
                    {formatQty(l.billed_qty)} {uomName.get(line?.uom_id)}
                  </td>
                  <td className="text-right tabular-nums">{formatQty(l.accepted_qty)}</td>
                  <td className="text-right font-mono">{rupiah(l.price)}</td>
                  <td className="text-right font-mono">{rupiah(Math.round(Number(l.billed_qty) * Number(l.price) * 100) / 100)}</td>
                </tr>
              )
            })}
            {extra
              .filter(([, amount]) => amount !== 0)
              .map(([label, amount]) => (
                <tr key={label}>
                  <td colSpan={5}>{label}</td>
                  <td className="text-right font-mono">{rupiah(amount)}</td>
                </tr>
              ))}
            <tr>
              <td className="font-semibold" colSpan={5}>
                Total
              </td>
              <td className="text-right font-mono font-semibold">{rupiah(v.total)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {status === 'verified' && (sum('to_stock') !== 0 || sum('to_variance') !== 0) && (
        <p className="small text-ink-muted">
          Selisih harga: {rupiah(sum('to_stock'))} masuk nilai stok, {rupiah(sum('to_variance'))} ke Selisih Harga Beli.
        </p>
      )}
      {status === 'verified' && (
        <p className="small text-ink-muted">
          Hutang {rupiah(v.payable)}
          {paidTotal > 0 && ` · sudah dibayar ${rupiah(paidTotal)}`}
          {paidTotal >= Number(v.payable) && Number(v.payable) > 0 && <span className="tag tag-ok ml-2">Lunas</span>}
        </p>
      )}
      {file.data?.signedUrl && (
        <a href={file.data.signedUrl} target="_blank" rel="noreferrer" className="btn">
          <Paperclip className="size-4" />
          Lihat Berkas Invoice
        </a>
      )}
      {status !== 'cancelled' && (
        <InvoiceActions business={id} invoice={v.id} approve={status === 'pending_approval' && approve.data === true} cancel={verify.data === true} />
      )}
    </div>
  )
}
