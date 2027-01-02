import { TriangleAlert } from 'lucide-react'

/** Peringatan tanggal mundur. `focusable` dimatikan bila ikonnya berada di dalam tautan. */
export function PastDateIcon({ label, focusable = true }: { label: string; focusable?: boolean }) {
  return (
    <span className="tip inline-flex align-text-bottom text-amber" data-tip={label} role="img" aria-label={label} tabIndex={focusable ? 0 : undefined}>
      <TriangleAlert className="size-4" />
    </span>
  )
}
