'use client'

import {
  Armchair,
  Bike,
  Calculator,
  ChevronLeft,
  ClipboardCheck,
  CreditCard,
  Gift,
  ListChecks,
  UtensilsCrossed,
  ChevronsUpDown,
  LayoutDashboard,
  LogOut,
  Building2,
  Clock,
  FileChartColumn,
  KeyRound,
  Receipt,
  Users,
  Menu,
  ShieldCheck,
  Store,
  X,
  type LucideIcon,
} from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState, type ReactNode } from 'react'

/** Nama ikon, bukan komponennya: data dari server tidak boleh berisi fungsi. */
const icons = {
  dashboard: LayoutDashboard,
  menu: UtensilsCrossed,
  modifier: ListChecks,
  channel: Bike,
  outlet: Store,
  payment: CreditCard,
  compliment: Gift,
  sales: Receipt,
  shift: Clock,
  settlement: ClipboardCheck,
  cashier: Calculator,
  member: Users,
  permission: ShieldCheck,
  pin: KeyRound,
  business: Building2,
  seating: Armchair,
  report: FileChartColumn,
} satisfies Record<string, LucideIcon>
export type IconName = keyof typeof icons

export interface NavItem {
  href: string
  label: string
  icon: IconName
  /** Kapan aktif. Bawaan: alamat persis sama dengan href. */
  match?: { prefix?: string; suffix?: string; exceptSuffix?: string }
}

export interface NavGroup {
  label: string
  items: NavItem[]
}

function isActive(path: string, item: NavItem) {
  const m = item.match
  if (!m) return path === item.href
  if (m.prefix && !path.startsWith(m.prefix)) return false
  if (m.suffix && !path.endsWith(m.suffix)) return false
  if (m.exceptSuffix && path.endsWith(m.exceptSuffix)) return false
  return true
}

interface Props {
  /** Nama usaha, atau "Admin Kontinu" di halaman admin. */
  businessName: string
  email: string
  groups: NavGroup[]
  signOut: () => Promise<void>
  /** Isi di ujung kanan header, misalnya pilihan outlet. */
  headerEnd?: ReactNode
  children: ReactNode
}

const COLLAPSED_KEY = 'kontinu.sidebar.collapsed'

export function AppShell({ businessName, email, groups, signOut, headerEnd, children }: Props) {
  const path = usePathname()
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)

  useEffect(() => setCollapsed(localStorage.getItem(COLLAPSED_KEY) === '1'), [])
  useEffect(() => setMobileOpen(false), [path])

  const toggle = () => {
    setCollapsed(value => {
      localStorage.setItem(COLLAPSED_KEY, value ? '0' : '1')
      return !value
    })
  }

  const current = groups.flatMap(g => g.items).find(item => isActive(path, item))
  // Di ponsel sidebar selalu lebar saat dibuka.
  const narrow = collapsed && !mobileOpen

  return (
    <div className="flex min-h-dvh bg-surface-200">
      {mobileOpen && (
        <div className="fixed inset-0 z-30 bg-ink/40 md:hidden" aria-hidden="true" onClick={() => setMobileOpen(false)} />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex flex-col border-r border-line bg-surface-200 transition-[width,transform] duration-200 md:sticky md:top-0 md:h-dvh md:translate-x-0 md:border-r-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        } ${narrow ? 'w-16' : 'w-64'}`}
        aria-label="Navigasi"
      >
        <div className={`flex h-14 shrink-0 items-center gap-3 ${narrow ? 'justify-center' : 'px-5'}`}>
          <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-md bg-brand text-sm font-bold text-on-brand">
            K
          </span>
          {!narrow && <span className="text-lg font-bold tracking-tight">Kontinu</span>}
          <button
            type="button"
            className="btn btn-ghost btn-icon ml-auto md:hidden"
            aria-label="Tutup Menu"
            onClick={() => setMobileOpen(false)}
          >
            <X className="size-5" />
          </button>
        </div>

        <div className={narrow ? 'px-2 pb-2' : 'px-3 pb-2'}>
          <Link
            href="/"
            className={`tip tip-right flex h-10 items-center gap-3 rounded-md border border-line bg-surface-100 text-sm font-semibold hover:bg-surface-300 ${
              narrow ? 'justify-center' : 'px-3'
            }`}
            data-tip={narrow ? `${businessName} · ganti usaha` : undefined}
            aria-label={`${businessName}, ganti usaha`}
          >
            <Store className="size-4 shrink-0 text-ink-muted" />
            {!narrow && (
              <>
                <span className="flex-1 truncate">{businessName}</span>
                <ChevronsUpDown className="size-4 shrink-0 text-ink-muted" />
              </>
            )}
          </Link>
        </div>

        <nav className={`flex-1 space-y-5 py-3 ${narrow ? 'px-2' : 'overflow-y-auto px-3'}`}>
          {groups.map(group => (
            <div key={group.label}>
              {!narrow && <h3 className="mb-1 px-3 text-[10px] font-bold tracking-widest text-ink-muted uppercase">{group.label}</h3>}
              <ul className="space-y-0.5">
                {group.items.map(item => {
                  const active = isActive(path, item)
                  const Icon = icons[item.icon]
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? 'page' : undefined}
                        aria-label={narrow ? item.label : undefined}
                        data-tip={narrow ? item.label : undefined}
                        className={`tip tip-right flex h-9 items-center gap-3 rounded-md text-sm font-medium ${
                          narrow ? 'justify-center' : 'px-3'
                        } ${active ? 'bg-surface-300 text-brand-strong' : 'text-ink-muted hover:bg-surface-100 hover:text-ink'}`}
                      >
                        <Icon className="size-[18px] shrink-0" />
                        {!narrow && <span className="truncate">{item.label}</span>}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="space-y-1 border-t border-line p-3">
          {!narrow && <p className="truncate px-3 pb-1 text-xs text-ink-muted">{email}</p>}
          <form action={signOut}>
            <button
              className={`tip tip-right flex h-9 w-full items-center gap-3 rounded-md text-sm font-medium text-ink-muted hover:bg-error/10 hover:text-error ${
                narrow ? 'justify-center' : 'px-3'
              }`}
              aria-label={narrow ? 'Keluar' : undefined}
              data-tip={narrow ? 'Keluar' : undefined}
            >
              <LogOut className="size-[18px] shrink-0" />
              {!narrow && <span>Keluar</span>}
            </button>
          </form>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b border-line bg-surface-200/95 px-3 backdrop-blur md:border-b-0 md:px-4">
          <button
            type="button"
            className="btn btn-ghost btn-icon md:hidden"
            aria-label="Buka Menu"
            onClick={() => setMobileOpen(true)}
          >
            <Menu className="size-5" />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-icon tip hidden md:inline-flex"
            aria-label={collapsed ? 'Lebarkan Sidebar' : 'Ciutkan Sidebar'}
            data-tip={collapsed ? 'Lebarkan Sidebar' : 'Ciutkan Sidebar'}
            aria-expanded={!collapsed}
            onClick={toggle}
          >
            <ChevronLeft className={`size-5 transition-transform ${collapsed ? 'rotate-180' : ''}`} />
          </button>
          <div className="mx-2 hidden h-4 w-px bg-line md:block" aria-hidden="true" />
          <p className="min-w-0 flex-1 truncate text-sm font-medium text-ink-muted">
            {businessName}
            {current && <span className="text-ink"> / {current.label}</span>}
          </p>
          {headerEnd && <div className="shrink-0">{headerEnd}</div>}
        </header>
        {/* Panel konten bersudut tumpul di atas latar putih, isinya memakai seluruh lebar. */}
        <main className="min-w-0 flex-1 bg-surface-100 p-4 md:mr-3 md:mb-3 md:rounded-xl md:border md:border-line md:p-6">
          {children}
        </main>
      </div>
    </div>
  )
}
