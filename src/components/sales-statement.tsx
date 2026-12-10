import type { DashboardTotals } from '@/lib/dashboard'
import { formatRupiah } from '@/lib/menu'

type Line = { sign: '' | '−' | '+' | '='; label: string; value: (t: DashboardTotals) => number; strong?: boolean }

/** Service dan pajak yang ditambahkan saat bayar (harga menu belum termasuk). Nol bila harga nett. */
const addedCharges = (t: DashboardTotals) => t.total - (t.gross - t.discount)

/**
 * Rincian Penjualan: Item Sales − Diskon − Void = Revenue Gross (bila harga nett);
 * Revenue Gross − Service − Pajak = Revenue Net. Baris tambahan service dan pajak di luar harga
 * hanya tampil bila ada.
 */
export function SalesStatement({ current, previous, previousLabel }: { current: DashboardTotals; previous: DashboardTotals; previousLabel: string }) {
  const lines: Line[] = [
    { sign: '', label: 'Item Sales', value: t => t.item_sales },
    { sign: '−', label: 'Diskon', value: t => t.discount },
    { sign: '−', label: 'Void', value: t => t.void_value },
    ...(addedCharges(current) !== 0 || addedCharges(previous) !== 0
      ? [{ sign: '+' as const, label: 'Service & Pajak di Luar Harga', value: addedCharges }]
      : []),
    { sign: '=', label: 'Revenue Gross', value: t => t.total, strong: true },
    { sign: '−', label: 'Service', value: t => t.service },
    { sign: '−', label: 'Pajak', value: t => t.tax },
    { sign: '=', label: 'Revenue Net', value: t => t.net, strong: true },
  ]
  return (
    <section className="rounded-lg border border-line bg-surface-200 p-4">
      <h3 className="heading">Rincian Penjualan</h3>
      <p className="small text-ink-muted">Item Sales dan Void memakai harga menu. Compliment tidak dihitung.</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-ink-muted">
              <th scope="col" className="py-1.5 text-left font-medium">
                <span className="sr-only">Pos</span>
              </th>
              <th scope="col" className="py-1.5 pl-3 text-right font-medium">
                Periode Ini
              </th>
              <th scope="col" className="py-1.5 pl-3 text-right font-medium">
                {previousLabel}
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map(line => (
              <tr key={line.label} className={line.strong ? 'border-t border-line font-semibold' : ''}>
                <th scope="row" className="py-1.5 text-left font-[inherit]">
                  <span className="inline-block w-4 text-ink-muted" aria-hidden="true">
                    {line.sign}
                  </span>
                  {line.label}
                </th>
                <td className="py-1.5 pl-3 text-right font-mono tabular-nums whitespace-nowrap">{formatRupiah(line.value(current))}</td>
                <td className="py-1.5 pl-3 text-right font-mono text-ink-muted tabular-nums whitespace-nowrap">
                  {formatRupiah(line.value(previous))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
