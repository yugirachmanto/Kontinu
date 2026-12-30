import { ChevronRight } from 'lucide-react'
import Link from 'next/link'

/** Pilih outlet untuk membuat dokumen baru. */
export function OutletLinks({ outlets, href }: { outlets: { id: string; code: string; name: string }[]; href: (outlet: string) => string }) {
  if (outlets.length === 0) return <p className="small text-ink-muted">Belum ada outlet aktif yang bisa Anda akses.</p>
  return (
    <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
      {outlets.map(o => (
        <li key={o.id}>
          <Link href={href(o.id)} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-100 focus-visible:bg-surface-100">
            <span className="min-w-0 flex-1 font-semibold">
              {o.name} <span className="small font-normal text-ink-muted">{o.code}</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  )
}
