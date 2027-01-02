import { ChevronDown, Info } from 'lucide-react'
import { withIndirect, type MenuCost } from '@/lib/bom'
import { formatRupiah } from '@/lib/menu'

/**
 * HPP satu menu: angkanya, rentang antar outlet, dan penanda bila ada bahan yang masih harga awal
 * atau langsung dibebankan. Ditekan: rincian biaya dan nama bahannya.
 */
export function CostCell({
  cost,
  bps,
  names,
  prefix,
  note,
}: {
  cost: MenuCost
  bps: number
  names: Record<string, string>
  prefix?: string
  /** Baris kecil di bawah angka, misalnya food cost. */
  note?: string
}) {
  if (cost.direct == null) return null
  const direct = Math.round(cost.direct)
  const total = withIndirect(cost.direct, bps)
  const range =
    cost.min != null && cost.max != null && withIndirect(cost.min, bps) !== withIndirect(cost.max, bps)
      ? `${formatRupiah(withIndirect(cost.min, bps))} – ${formatRupiah(withIndirect(cost.max, bps))} antar outlet`
      : null
  const list = (ids: string[]) => ids.map(id => names[id] ?? 'Item').join(', ')
  const flagged = cost.initial.length > 0 || cost.expensed.length > 0
  return (
    <details className="group font-sans">
      <summary className="flex cursor-pointer list-none flex-col items-end max-sm:items-start md:items-end [&::-webkit-details-marker]:hidden">
        <span className="inline-flex items-center gap-1">
          {flagged && <Info className="size-3.5 text-amber" aria-label="Ada bahan berharga awal atau Rp0" />}
          <span className="font-mono">
            {prefix ? `${prefix} ` : ''}
            {formatRupiah(total)}
          </span>
          <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
        </span>
        {note && <span className="small text-ink-muted">{note}</span>}
        {range && <span className="small text-ink-muted">{range}</span>}
      </summary>
      <div className="small mt-2 max-w-64 space-y-1 rounded-md border border-line px-3 py-2 text-left text-ink-muted md:ml-auto">
        <p>Bahan Langsung: {formatRupiah(direct)}</p>
        <p>Biaya Tidak Langsung: {formatRupiah(total - direct)}</p>
        {cost.initial.length > 0 && <p>Masih harga awal: {list(cost.initial)}</p>}
        {cost.expensed.length > 0 && <p>Langsung dibebankan (Rp0): {list(cost.expensed)}</p>}
      </div>
    </details>
  )
}
