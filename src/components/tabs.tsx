'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

export interface Tab {
  href: string
  label: string
}

/** Tab berupa tautan: tiap tab punya alamat sendiri, aktif bila alamatnya sama persis. */
export function Tabs({ tabs, label }: { tabs: Tab[]; label: string }) {
  const path = usePathname()
  return (
    <nav aria-label={label} className="border-b border-line">
      <ul className="-mb-px flex gap-1 overflow-x-auto">
        {tabs.map(tab => {
          const active = path === tab.href
          return (
            <li key={tab.href} className="shrink-0">
              <Link
                href={tab.href}
                aria-current={active ? 'page' : undefined}
                className={`flex h-10 items-center border-b-2 px-3 text-sm font-semibold ${
                  active ? 'border-brand text-brand-strong' : 'border-transparent text-ink-muted hover:text-ink'
                }`}
              >
                {tab.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
