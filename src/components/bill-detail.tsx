import { formatTime } from '@/lib/devices'
import { formatRupiah } from '@/lib/menu'
import {
  adjustmentLabel,
  approvalLabel,
  formatRate,
  orderLabel,
  received,
  refundedOf,
  voidApprovalLabel,
  voidStatusName,
  type SaleAdjustment,
  type SaleBill,
  type SalesSummary,
} from '@/lib/sales-history'
import { voidReasonName } from '@/lib/void'

/** Alasan dan penyetuju diskon atau compliment. */
function AdjustmentNote({ adjustment }: { adjustment: SaleAdjustment }) {
  return (
    <p className="small text-ink-muted">
      <span className="tag">{adjustmentLabel(adjustment)}</span> {adjustment.reason} · {approvalLabel(adjustment)}
      {!adjustment.approval_valid && <span className="text-error"> · Persetujuan Perlu Dicek</span>}
    </p>
  )
}

function Row({ label, value, strong, hint }: { label: string; value: string; strong?: boolean; hint?: string }) {
  return (
    <div className={`flex justify-between gap-4 py-1.5 ${strong ? 'font-semibold' : ''}`}>
      <dt className={strong ? '' : 'text-ink-muted'}>
        {label}
        {hint && <span className="small text-ink-muted"> {hint}</span>}
      </dt>
      <dd className="font-mono">{value}</dd>
    </div>
  )
}

/** Rincian satu struk: item, hitungan, dan pembayaran. Dipakai di kasir dan kantor belakang. */
export function BillDetail({ bill, timezone }: { bill: SaleBill; timezone: string }) {
  return (
    <div className="space-y-5">
      {(bill.offline || bill.price_mismatch || bill.approval_issue) && (
        <div className="small space-y-1 rounded-md border border-line bg-surface-200 px-3 py-2">
          {bill.offline && <p>Dicatat saat kasir offline dan terkirim susulan.</p>}
          {bill.price_mismatch && (
            <p className="text-error">
              Selisih Harga: harga atau pajak/service di tablet saat transaksi berbeda dengan pengaturan server ketika terkirim. Yang tercatat
              adalah yang dibayar pelanggan.
            </p>
          )}
          {bill.approval_issue && (
            <p className="text-error">
              Persetujuan Perlu Dicek: diskon atau compliment di struk ini diberikan saat offline, tetapi saat terkirim pemberi atau
              penyetujunya tidak lagi berizin, atau diskonnya melebihi batas outlet. Penjualan tetap tercatat apa adanya.
            </p>
          )}
        </div>
      )}
      <dl className="small">
        <Row label="Waktu" value={formatTime(bill.paid_at, timezone)} />
        <Row label="Jenis Pesanan" value={orderLabel(bill)} />
        {bill.channel_order_ref && <Row label="No. Pesanan Kanal" value={bill.channel_order_ref} />}
        {bill.queue_number !== null && <Row label="No. Antrean" value={String(bill.queue_number)} />}
      </dl>

      <ul className="divide-y divide-line border-y border-line">
        {bill.items.map(item => (
          <li key={item.line_no} className="flex justify-between gap-4 py-2">
            <div className="min-w-0">
              <p>
                <span className="font-mono">{item.qty}×</span> {item.name}
              </p>
              {item.modifiers.map(m => (
                <p key={`${m.group_name}-${m.name}`} className="small text-ink-muted">
                  {m.group_name}: {m.name}
                  {m.extra_price > 0 && ` (+${formatRupiah(m.extra_price)})`}
                </p>
              ))}
              {item.note && <p className="small text-ink-muted italic">{item.note}</p>}
              {item.adjustment && <AdjustmentNote adjustment={item.adjustment} />}
              {item.voided_qty > 0 && (
                <p className="small">
                  <span className="tag tag-warn">{item.voided_qty === item.qty ? 'Void' : `Void ${item.voided_qty} dari ${item.qty}`}</span>
                </p>
              )}
            </div>
            {item.compliment || item.discount > 0 ? (
              <span className="shrink-0 text-right font-mono">
                <s className="small block text-ink-muted">{formatRupiah(item.line_total)}</s>
                {formatRupiah(item.compliment ? 0 : item.line_total - item.discount)}
              </span>
            ) : (
              <span className="shrink-0 font-mono">{formatRupiah(item.line_total)}</span>
            )}
          </li>
        ))}
      </ul>

      <dl>
        <Row label="Subtotal" value={formatRupiah(bill.gross)} />
        {bill.discount - bill.order_discount > 0 && <Row label="Diskon Item" value={`−${formatRupiah(bill.discount - bill.order_discount)}`} />}
        {bill.order_discount > 0 && (
          <Row
            label="Diskon Pesanan"
            hint={bill.order_adjustment?.mode === 'percent' ? formatRate(bill.order_adjustment.value ?? 0) : undefined}
            value={`−${formatRupiah(bill.order_discount)}`}
          />
        )}
        {bill.service > 0 && (
          <Row label={`Service ${formatRate(bill.service_bps)}`} hint={bill.service_included ? '(termasuk harga)' : undefined} value={formatRupiah(bill.service)} />
        )}
        {bill.tax > 0 && (
          <Row label={`Pajak ${formatRate(bill.tax_bps)}`} hint={bill.tax_included ? '(termasuk harga)' : undefined} value={formatRupiah(bill.tax)} />
        )}
        <Row label="Total" value={formatRupiah(bill.total)} strong />
        {bill.items.some(i => i.compliment) && (
          <Row
            label="Compliment (Tidak Ditagih)"
            value={formatRupiah(bill.items.filter(i => i.compliment).reduce((sum, i) => sum + i.line_total, 0))}
          />
        )}
        {bill.cash_rounding !== 0 && (
          <>
            <Row label="Pembulatan Tunai" value={`−${formatRupiah(-bill.cash_rounding)}`} />
            <Row label="Dibayar" value={formatRupiah(received(bill))} strong />
          </>
        )}
      </dl>

      {bill.order_adjustment && <AdjustmentNote adjustment={bill.order_adjustment} />}

      {bill.voids.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-semibold">{voidStatusName[bill.void_status] || 'Void'}</h3>
          <ul className="space-y-3">
            {bill.voids.map(v => {
              const names = new Map(bill.items.map(i => [i.id, i.name]))
              return (
                <li key={v.id} className="small space-y-1 rounded-md border border-line bg-surface-200 px-3 py-2">
                  <p className="flex flex-wrap items-center gap-1">
                    <span className="tag tag-warn">{v.kind === 'full' ? 'Void' : 'Void Sebagian'}</span>
                    <span className="font-mono">{formatTime(v.voided_at, timezone)}</span>
                    <span className="text-ink-muted">· {v.source === 'office' ? 'Back office' : 'Tablet kasir'}</span>
                  </p>
                  <p>
                    {voidReasonName[v.reason]}
                    <span className="text-ink-muted"> · {v.made ? 'Sudah Dibuat' : 'Belum Dibuat'}</span>
                    {v.note && <span className="text-ink-muted"> · {v.note}</span>}
                  </p>
                  <p className="text-ink-muted">
                    {v.lines.map(l => `${l.qty}× ${names.get(l.order_item_id) ?? 'Item'}`).join(', ')}
                  </p>
                  <p className="text-ink-muted">
                    {voidApprovalLabel(v)}
                    {!v.approval_valid && <span className="text-error"> · Persetujuan Perlu Dicek</span>}
                    {v.offline && ' · Terkirim susulan'}
                    {v.after_settlement && ' · Setelah hari ditutup'}
                  </p>
                  <p>
                    Total {formatRupiah(v.before_total)} → {formatRupiah(v.after_total)} · Dikembalikan{' '}
                    <span className="font-mono">{formatRupiah(v.refund)}</span>
                    {v.refunds.length > 0 && <span className="text-ink-muted"> lewat {v.refunds.map(r => r.method_name).join(' + ')}</span>}
                    {v.refund_rounding !== 0 && <span className="text-ink-muted"> (pembulatan {formatRupiah(v.refund_rounding)})</span>}
                  </p>
                </li>
              )
            })}
          </ul>
          <dl>
            <Row label="Dikembalikan" value={`−${formatRupiah(refundedOf(bill))}`} />
            <Row label="Bersih Diterima" value={formatRupiah(received(bill) - refundedOf(bill))} strong />
          </dl>
        </div>
      )}

      <div className="space-y-1">
        <h3 className="font-semibold">Pembayaran</h3>
        <dl className="divide-y divide-line">
          {bill.payments
            .filter(p => p.amount > 0)
            .map(p => (
              <div key={`${p.kind}-${p.method_name}`} className="py-1.5">
                <Row label={p.method_name} value={formatRupiah(p.amount)} />
                {p.tendered !== null && (
                  <p className="small text-ink-muted">
                    Diterima {formatRupiah(p.tendered)} · Kembalian {formatRupiah(p.change ?? 0)}
                  </p>
                )}
              </div>
            ))}
        </dl>
      </div>
    </div>
  )
}

/** Ringkasan di atas daftar struk: jumlah struk, uang diterima, dan per metode bayar. */
export function SalesSummaryCard({ summary }: { summary: SalesSummary }) {
  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap gap-x-8 gap-y-2">
        <div>
          <p className="small text-ink-muted">Struk</p>
          <p className="font-mono text-xl font-semibold">{summary.count}</p>
        </div>
        <div>
          <p className="small text-ink-muted">Diterima</p>
          <p className="font-mono text-xl font-semibold">{formatRupiah(summary.received)}</p>
        </div>
        {summary.rounding !== 0 && (
          <div>
            <p className="small text-ink-muted">Pembulatan Tunai</p>
            <p className="font-mono text-xl">−{formatRupiah(-summary.rounding)}</p>
          </div>
        )}
        {summary.refunded > 0 && (
          <>
            <div>
              <p className="small text-ink-muted">Dikembalikan (Void)</p>
              <p className="font-mono text-xl">−{formatRupiah(summary.refunded)}</p>
            </div>
            <div>
              <p className="small text-ink-muted">Bersih</p>
              <p className="font-mono text-xl font-semibold">{formatRupiah(summary.net)}</p>
            </div>
          </>
        )}
      </div>
      {summary.byMethod.length > 0 && (
        <dl className="small divide-y divide-line border-t border-line">
          {summary.byMethod.map(m => (
            <div key={`${m.kind}-${m.name}`} className="flex justify-between gap-4 py-1.5">
              <dt className="text-ink-muted">{m.name}</dt>
              <dd className="font-mono">{formatRupiah(m.amount)}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}
