import { outletSales, type DashboardTotals } from '@/lib/dashboard'
import { formatRupiah } from '@/lib/menu'

type Line = { sign: '' | '−' | '+' | '='; label: string; value: (t: DashboardTotals) => number; strong?: boolean }

/** Service dan pajak yang ditambahkan saat bayar (harga menu belum termasuk). Nol bila harga nett. */
const addedCharges = (t: DashboardTotals) => t.total - (t.gross - t.discount)

/**
 * Rincian Penjualan sesuai blueprint: Item Sales (+ service dan pajak di luar harga) = Gross Sales;
 * Gross Sales − Diskon − Void − MDR = Sales Collect; Sales Collect − Service − Pajak = Revenue.
 * Baris tambahan service dan pajak di luar harga hanya tampil bila ada.
 */
export function SalesStatement({ current, previous, previousLabel }: { current: DashboardTotals; previous: DashboardTotals; previousLabel: string }) {
  const withAdded = addedCharges(current) !== 0 || addedCharges(previous) !== 0
  const lines: Line[] = [
    ...(withAdded
      ? [
          { sign: '' as const, label: 'Item Sales', value: (t: DashboardTotals) => t.item_sales },
          { sign: '+' as const, label: 'Service & Pajak di Luar Harga', value: addedCharges },
        ]
      : []),
    { sign: withAdded ? '=' : '', label: 'Gross Sales', value: t => outletSales(t).grossSales, strong: withAdded },
    { sign: '−', label: 'Diskon', value: t => t.discount },
    { sign: '−', label: 'Void', value: t => t.void_value },
    { sign: '−', label: 'MDR Perkiraan', value: t => outletSales(t).mdr },
    { sign: '=', label: 'Sales Collect', value: t => outletSales(t).salesCollect, strong: true },
    { sign: '−', label: 'Service', value: t => t.service },
    { sign: '−', label: 'Pajak', value: t => t.tax },
    { sign: '=', label: 'Revenue', value: t => outletSales(t).revenue, strong: true },
  ]
  return (
    <section className="rounded-lg border border-line bg-surface-200 p-4">
      <h3 className="heading">Rincian Penjualan</h3>
      <p className="small text-ink-muted">
        Item Sales dan Void memakai harga menu. Compliment tidak dihitung. MDR memakai persentase perkiraan tiap metode bayar.
      </p>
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
