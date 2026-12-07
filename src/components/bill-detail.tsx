import { formatTime } from '@/lib/devices'
import { formatRupiah } from '@/lib/menu'
import { formatRate, orderLabel, received, type SaleBill, type SalesSummary } from '@/lib/sales-history'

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
      {(bill.offline || bill.price_mismatch) && (
        <div className="small space-y-1 rounded-md border border-line bg-surface-200 px-3 py-2">
          {bill.offline && <p>Dicatat saat kasir offline dan terkirim susulan.</p>}
          {bill.price_mismatch && (
            <p className="text-error">
              Selisih Harga: harga atau pajak/service di tablet saat transaksi berbeda dengan pengaturan server ketika terkirim. Yang tercatat
              adalah yang dibayar pelanggan.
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
            </div>
            <span className="shrink-0 font-mono">{formatRupiah(item.line_total)}</span>
          </li>
        ))}
      </ul>

      <dl>
        <Row label="Subtotal" value={formatRupiah(bill.gross)} />
        {bill.service > 0 && (
          <Row label={`Service ${formatRate(bill.service_bps)}`} hint={bill.service_included ? '(termasuk harga)' : undefined} value={formatRupiah(bill.service)} />
        )}
        {bill.tax > 0 && (
          <Row label={`Pajak ${formatRate(bill.tax_bps)}`} hint={bill.tax_included ? '(termasuk harga)' : undefined} value={formatRupiah(bill.tax)} />
        )}
        <Row label="Total" value={formatRupiah(bill.total)} strong />
        {bill.cash_rounding !== 0 && (
          <>
            <Row label="Pembulatan Tunai" value={`−${formatRupiah(-bill.cash_rounding)}`} />
            <Row label="Dibayar" value={formatRupiah(received(bill))} strong />
          </>
        )}
      </dl>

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
