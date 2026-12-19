'use client'

import {
  Armchair,
  Bike,
  BookOpen,
  Calculator,
  ChefHat,
  PanelLeftClose,
  PanelLeftOpen,
  ClipboardCheck,
  CreditCard,
  NotebookPen,
  Gift,
  ListChecks,
  UtensilsCrossed,
  ChevronsUpDown,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  Building2,
  Boxes,
  Package,
  Ruler,
  ChevronDown,
  Clock,
  Plus,
  Settings,
  Wallet,
  FileChartColumn,
  KeyRound,
  Landmark,
  Receipt,
  Users,
  Menu,
  ShieldCheck,
  Store,
  X,
  type LucideIcon,
  ScrollText,
} from 'lucide-react'
import Link, { useLinkStatus } from 'next/link'
import { usePathname } from 'next/navigation'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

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
  order: NotebookPen,
  report: FileChartColumn,
  coa: BookOpen,
  finance: Landmark,
  plus: Plus,
  stock: Boxes,
  stall: ChefHat,
  item: Package,
  uom: Ruler,
  bom: ScrollText,
  settings: Settings,
  money: Wallet,
} satisfies Record<string, LucideIcon>
export type IconName = keyof typeof icons

export interface NavItem {
  href: string
  label: string
  icon: IconName
  /** Kapan aktif. Bawaan: alamat persis sama dengan href. */
  match?: { prefix?: string; suffix?: string; exceptSuffix?: string }
  /** Label pendek untuk navigasi bawah dan kotak modul di HP, misalnya "Beranda". */
  short?: string
}

/** Navigasi bawah di HP: alamat tombolnya (paling banyak 5), dan satu tombol utama di tengah. */
export interface MobileNav {
  hrefs: string[]
  primary?: string
  /** Kotak modul pilihan di Beranda (paling banyak 3); sisanya lewat kotak Lainnya. */
  tiles?: string[]
}

export interface NavGroup {
  label: string
  items: NavItem[]
  /** Bisa dibuka-tutup (grup produk dan Master). Dashboard dan Pengaturan tetap terbuka. */
  collapsible?: boolean
  /** Ikon grup saat sidebar diciutkan; bawaan ikon halaman pertamanya. */
  icon?: IconName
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
  /** Di HP: navigasi bawah per peran; modul lain lewat kotak modul di Beranda. Tanpa ini, sidebar lewat tombol ☰. */
  mobileNav?: MobileNav
  children: ReactNode
}

interface ShellContext {
  groups: NavGroup[]
  mobileNav?: MobileNav
  email: string
  businessName: string
  signOut: () => Promise<void>
}

const Shell = createContext<ShellContext | null>(null)

const COLLAPSED_KEY = 'kontinu.sidebar.collapsed'
/** Grup yang dibuka-tutup sendiri oleh pengguna, per email di perangkat ini. */
const groupsKey = (email: string) => `kontinu.sidebar.groups:${email}`

const groupActive = (path: string, group: NavGroup) => group.items.some(item => isActive(path, item))

export function AppShell({ businessName, email, groups, signOut, headerEnd, mobileNav, children }: Props) {
  const path = usePathname()
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)

  // Pilihan buka-tutup grup; grup yang berisi halaman aktif selalu terbuka.
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({})
  // Sidebar diciutkan: daftar halaman satu grup yang sedang dibuka dari ikonnya.
  const [flyout, setFlyout] = useState<{ label: string; top: number } | null>(null)

  useEffect(() => setCollapsed(localStorage.getItem(COLLAPSED_KEY) === '1'), [])
  useEffect(() => {
    try {
      setOpenGroups(JSON.parse(localStorage.getItem(groupsKey(email)) ?? '{}') as Record<string, boolean>)
    } catch {
      setOpenGroups({})
    }
  }, [email])
  useEffect(() => {
    setMobileOpen(false)
    setFlyout(null)
  }, [path])
  useEffect(() => {
    if (!flyout) return
    const close = (event: globalThis.KeyboardEvent) => event.key === 'Escape' && setFlyout(null)
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [flyout])

  const isOpen = (group: NavGroup) => !group.collapsible || groupActive(path, group) || openGroups[group.label] === true
  const toggleGroup = (group: NavGroup) => {
    setOpenGroups(value => {
      const next = { ...value, [group.label]: !isOpen(group) }
      localStorage.setItem(groupsKey(email), JSON.stringify(next))
      return next
    })
  }

  const toggle = () => {
    setCollapsed(value => {
      localStorage.setItem(COLLAPSED_KEY, value ? '0' : '1')
      return !value
    })
  }

  const current = groups.flatMap(g => g.items).find(item => isActive(path, item))
  // Di ponsel sidebar selalu lebar saat dibuka.
  const narrow = collapsed && !mobileOpen

  const allItems = groups.flatMap(g => g.items)
  const bottom = mobileNav ? mobileNav.hrefs.map(href => allItems.find(i => i.href === href)).filter(i => i !== undefined) : []

  return (
    <Shell.Provider value={{ groups, mobileNav, email, businessName, signOut }}>
      <div className="flex min-h-dvh bg-surface-200">
        {mobileOpen && <div className="fixed inset-0 z-30 bg-ink/40 md:hidden" aria-hidden="true" onClick={() => setMobileOpen(false)} />}

        <aside
          className={`fixed inset-y-0 left-0 z-40 ${bottom.length ? 'hidden md:flex' : 'flex'} flex-col border-r border-line bg-surface-200 transition-[width,transform] duration-200 md:sticky md:top-0 md:h-dvh md:translate-x-0 md:border-r-0 ${
            mobileOpen ? 'translate-x-0' : '-translate-x-full'
          } ${narrow ? 'w-16' : 'w-64'}`}
          aria-label="Navigasi"
        >
          <div className={`flex h-14 shrink-0 items-center gap-3 ${narrow ? 'justify-center' : 'px-5'}`}>
            <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-md bg-brand text-sm font-bold text-on-brand">
              K
            </span>
            {!narrow && <span className="text-lg font-bold tracking-tight">Kontinu</span>}
            <button type="button" className="btn btn-ghost btn-icon ml-auto md:hidden" aria-label="Tutup Menu" onClick={() => setMobileOpen(false)}>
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

          {/* Jarak rapat agar semua modul muat di layar laptop (±800 px) tanpa digulir. */}
          {narrow ? (
            // Diciutkan: satu ikon per grup; mengetuknya membuka daftar halaman grup itu.
            <nav className="flex-1 space-y-1 px-2 py-2">
              {groups.map(group => {
                const active = groupActive(path, group)
                const Icon = icons[group.icon ?? group.items[0]!.icon]
                const shown = flyout?.label === group.label
                return (
                  <button
                    key={group.label}
                    type="button"
                    aria-label={group.label}
                    aria-haspopup="menu"
                    aria-expanded={shown}
                    data-tip={shown ? undefined : group.label}
                    onClick={event => {
                      const rect = event.currentTarget.getBoundingClientRect()
                      setFlyout(shown ? null : { label: group.label, top: rect.top })
                    }}
                    className={`tip tip-right flex h-9 w-full items-center justify-center rounded-md ${
                      active ? 'bg-surface-300 text-brand-strong' : 'text-ink-muted hover:bg-surface-100 hover:text-ink'
                    }`}
                  >
                    <Icon className="size-[18px] shrink-0" aria-hidden="true" />
                  </button>
                )
              })}
            </nav>
          ) : (
            <nav className="flex-1 space-y-3 overflow-y-auto px-3 py-2">
              {groups.map(group => {
                const open = isOpen(group)
                const listId = `grup-${group.label.replace(/[^a-z]/gi, '-').toLowerCase()}`
                return (
                  <div key={group.label}>
                    {group.collapsible ? (
                      <button
                        type="button"
                        aria-expanded={open}
                        aria-controls={listId}
                        onClick={() => toggleGroup(group)}
                        className="mb-0.5 flex h-6 w-full items-center gap-1 rounded-md px-3 text-left text-[10px] font-bold tracking-widest text-ink-muted uppercase hover:text-ink"
                      >
                        <span className="flex-1 truncate">{group.label}</span>
                        <ChevronDown className={`size-3.5 shrink-0 transition-transform ${open ? '' : '-rotate-90'}`} aria-hidden="true" />
                      </button>
                    ) : (
                      <h3 className="mb-0.5 px-3 text-[10px] font-bold tracking-widest text-ink-muted uppercase">{group.label}</h3>
                    )}
                    {open && (
                      <ul id={listId} className="space-y-0.5">
                        {group.items.map(item => (
                          <SideLink key={item.href} item={item} active={isActive(path, item)} />
                        ))}
                      </ul>
                    )}
                  </div>
                )
              })}
            </nav>
          )}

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

        {narrow && flyout && (
          <>
            <div className="fixed inset-0 z-40" aria-hidden="true" onClick={() => setFlyout(null)} />
            <div
              role="menu"
              aria-label={flyout.label}
              style={{
                top: Math.max(
                  8,
                  Math.min(flyout.top - 8, window.innerHeight - 64 - 36 * (groups.find(g => g.label === flyout.label)?.items.length ?? 1)),
                ),
              }}
              className="fixed left-[68px] z-50 w-56 rounded-xl border border-line bg-surface-200 p-1.5 shadow-[0_8px_24px_rgb(16_26_20/0.14)]"
            >
              <p className="px-3 pt-1 pb-1.5 text-[10px] font-bold tracking-widest text-ink-muted uppercase">{flyout.label}</p>
              <ul className="space-y-0.5">
                {groups
                  .find(g => g.label === flyout.label)
                  ?.items.map(item => (
                    <SideLink key={item.href} item={item} active={isActive(path, item)} role="menuitem" />
                  ))}
              </ul>
            </div>
          </>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 flex h-[calc(3.5rem+env(safe-area-inset-top))] shrink-0 items-center gap-2 border-b border-line bg-surface-200/95 px-3 pt-[env(safe-area-inset-top)] backdrop-blur md:border-b-0 md:px-4">
            <button
              type="button"
              className={`btn btn-ghost btn-icon md:hidden ${bottom.length ? 'hidden' : ''}`}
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
              {collapsed ? <PanelLeftOpen className="size-5" /> : <PanelLeftClose className="size-5" />}
            </button>
            <div className="mx-2 hidden h-4 w-px bg-line md:block" aria-hidden="true" />
            <p className="min-w-0 flex-1 truncate text-sm font-medium text-ink-muted">
              {businessName}
              {current && <span className="text-ink"> / {current.label}</span>}
            </p>
            {headerEnd && <div className="shrink-0">{headerEnd}</div>}
            {bottom.length > 0 && <AccountMenu email={email} signOut={signOut} />}
          </header>
          {/* Panel konten bersudut tumpul di atas latar putih, isinya memakai seluruh lebar. */}
          <main
            className={`min-w-0 flex-1 bg-surface-100 p-3 md:mr-3 md:mb-3 md:rounded-xl md:border md:border-line md:p-6 ${
              bottom.length ? 'pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-6' : ''
            }`}
          >
            {children}
          </main>
        </div>
        {bottom.length > 0 && <BottomNav items={bottom} primary={mobileNav?.primary} path={path} />}
      </div>
    </Shell.Provider>
  )
}

/** Satu halaman di sidebar lebar atau di daftar grup saat sidebar diciutkan. */
function SideLink({ item, active, role }: { item: NavItem; active: boolean; role?: 'menuitem' }) {
  const Icon = icons[item.icon]
  return (
    <li>
      <Link
        href={item.href}
        role={role}
        aria-current={active ? 'page' : undefined}
        className={`flex h-8 items-center gap-3 rounded-md px-3 text-sm font-medium ${
          active ? 'bg-surface-300 text-brand-strong' : 'text-ink-muted hover:bg-surface-100 hover:text-ink'
        }`}
      >
        <NavIcon icon={Icon} className="size-[18px] shrink-0" />
        <span className="truncate">{item.label}</span>
      </Link>
    </li>
  )
}

/**
 * Navigasi bawah khusus HP: bilah bulat yang melayang di atas konten, tepat di atas garis gestur iPhone
 * (jarak aman dikurangi 14 px: garisnya sendiri hanya menempati bagian bawah area itu),
 * dengan pekerjaan utama peran ini berupa tombol bulat yang menonjol di tengah; tombol aktif berwarna hijau tebal. Halaman yang tidak ada di sini
 * (dibuka dari kotak modul di Beranda) menandai Beranda, jalan kembalinya.
 */
function BottomNav({ items, primary, path }: { items: NavItem[]; primary?: string; path: string }) {
  const current = items.find(item => isActive(path, item))
  const center = items.findIndex(item => item.href === primary)
  // Tombol tengah tetap di tengah walau jumlah tombol di kiri dan kanannya berbeda (misalnya pelayan).
  const left = center < 0 ? items : items.slice(0, center)
  const right = center < 0 ? [] : items.slice(center + 1)
  const pad = Math.max(left.length, right.length)
  const slots: (NavItem | null)[] =
    center < 0 ? items : [...Array(pad - left.length).fill(null), ...left, items[center]!, ...right, ...Array(pad - right.length).fill(null)]

  return (
    <nav
      aria-label="Navigasi Utama"
      className="fixed inset-x-3 bottom-[max(0.5rem,calc(env(safe-area-inset-bottom)-0.875rem))] z-30 mx-auto max-w-md rounded-full border border-line bg-surface-200/95 shadow-[0_8px_28px_rgb(17_27_33/0.14)] backdrop-blur md:hidden"
    >
      <ul className="flex h-[60px] items-center px-2">
        {slots.map((item, index) => {
          if (!item) return <li key={`kosong-${index}`} className="flex-1" aria-hidden="true" />
          const Icon = icons[item.icon]
          const active = current ? current === item : item === items[0]
          const label = item.short ?? item.label
          if (item.href === primary) {
            return (
              <li key={item.href} className="flex flex-1 justify-center">
                <Link
                  href={item.href}
                  aria-label={label}
                  aria-current={active ? 'page' : undefined}
                  className="-mt-6 grid size-[52px] place-items-center rounded-full bg-brand text-on-brand shadow-[0_6px_16px_rgb(7_94_84/0.3)] ring-4 ring-surface-100 active:scale-95"
                >
                  <NavIcon icon={Icon} className="size-6" />
                </Link>
              </li>
            )
          }
          return (
            <li key={item.href} className="flex flex-1 justify-center">
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`flex h-12 w-full max-w-[72px] flex-col items-center justify-center gap-1 rounded-full text-[10px] leading-none active:bg-surface-100 ${
                  active ? 'font-bold text-brand' : 'font-medium text-ink-muted'
                }`}
              >
                <NavIcon icon={Icon} className="size-5" strokeWidth={active ? 2.5 : 1.75} />
                <span className="max-w-full truncate px-1">{label}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/** Tombol akun di header HP: email, Ganti Usaha, dan Keluar (di desktop ada di sidebar). */
function AccountMenu({ email, signOut }: { email: string; signOut: () => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const path = usePathname()
  useEffect(() => setOpen(false), [path])
  return (
    <div className="relative md:hidden">
      <button
        type="button"
        className="grid size-9 place-items-center rounded-full bg-surface-300 text-sm font-bold text-brand uppercase"
        aria-label="Akun"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
      >
        {email.slice(0, 1) || '?'}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" aria-hidden="true" onClick={() => setOpen(false)} />
          <div
            role="menu"
            className="absolute right-0 z-50 mt-2 w-64 max-w-[calc(100vw-24px)] rounded-xl border border-line bg-surface-200 p-1.5 shadow-[0_8px_24px_rgb(16_26_20/0.14)]"
          >
            <p className="truncate px-3 py-2 text-xs text-ink-muted">{email}</p>
            <Link href="/" role="menuitem" className="flex h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium active:bg-surface-100">
              <ChevronsUpDown className="size-4 text-ink-muted" />
              Ganti Usaha
            </Link>
            <form action={signOut}>
              <button
                role="menuitem"
                className="flex h-11 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium text-error active:bg-error/10"
              >
                <LogOut className="size-4" />
                Keluar
              </button>
            </form>
          </div>
        </>
      )}
    </div>
  )
}

function Tile({ item, onClick }: { item: NavItem; onClick?: () => void }) {
  const Icon = icons[item.icon]
  const body = (
    <>
      <NavIcon icon={Icon} className="size-5 text-brand" />
      <span className="line-clamp-2">{item.short ?? item.label}</span>
    </>
  )
  const className =
    'flex h-16 w-full flex-col items-center justify-center gap-1 rounded-xl border border-line bg-surface-200 px-1 text-center text-[11px] leading-tight font-medium active:bg-surface-300'
  return (
    <Link href={item.href} className={className} onClick={onClick}>
      {body}
    </Link>
  )
}

/**
 * Kotak modul di Beranda, khusus HP: satu baris berisi 3 modul pilihan peran ini dan Lainnya, yang
 * membuka panel bawah berisi semua modul lain. Bila sisanya 4 atau kurang, semuanya langsung tampil.
 */
export function ModuleTiles() {
  const shell = useContext(Shell)
  const [open, setOpen] = useState(false)
  if (!shell?.mobileNav) return null
  const inBottom = new Set(shell.mobileNav.hrefs)
  const rest = shell.groups.flatMap(g => g.items).filter(item => !inBottom.has(item.href))
  if (rest.length === 0) return null
  const picked = (shell.mobileNav.tiles ?? []).map(href => rest.find(i => i.href === href)).filter(i => i !== undefined)
  const shown = rest.length <= 4 ? rest : [...picked, ...rest.filter(i => !picked.includes(i))].slice(0, 3)
  const more = rest.filter(i => !shown.includes(i))

  return (
    <section aria-label="Modul Lain" className="md:hidden">
      <ul className="grid grid-cols-4 gap-2">
        {shown.map(item => (
          <li key={item.href}>
            <Tile item={item} />
          </li>
        ))}
        {more.length > 0 && (
          <li>
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => setOpen(true)}
              className="flex h-16 w-full flex-col items-center justify-center gap-1 rounded-xl border border-line bg-surface-200 px-1 text-[11px] leading-tight font-medium active:bg-surface-300"
            >
              <LayoutGrid className="size-5 text-brand" aria-hidden="true" />
              Lainnya
            </button>
          </li>
        )}
      </ul>
      {open && (
        <MoreSheet
          sections={shell.groups.map(g => ({ label: g.label, items: g.items.filter(i => more.includes(i)) })).filter(g => g.items.length > 0)}
          onClose={() => setOpen(false)}
        />
      )}
    </section>
  )
}

/** Panel bawah berisi semua modul lain per grup (nama grup sama dengan sidebar). Ditutup dengan menyentuh latar, Esc, atau menggeser ke bawah. */
function MoreSheet({ sections, onClose }: { sections: { label: string; items: NavItem[] }[]; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const start = useRef<number | null>(null)
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) {
      dialog.showModal()
      dialog.focus()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      aria-label="Semua Modul"
      className="more-sheet"
      onClose={onClose}
      onClick={event => {
        if (event.target === event.currentTarget) event.currentTarget.close()
      }}
      onTouchStart={event => (start.current = event.touches[0]?.clientY ?? null)}
      onTouchEnd={event => {
        const end = event.changedTouches[0]?.clientY
        if (start.current !== null && end !== undefined && end - start.current > 60) ref.current?.close()
        start.current = null
      }}
    >
      <span className="sheet-grip" aria-hidden="true" />
      <h2 className="heading px-5 pt-3 pb-1">Semua Modul</h2>
      <div className="max-h-[70dvh] space-y-3 overflow-y-auto px-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
        {sections.map(section => (
          <section key={section.label}>
            <h3 className="px-1 pb-1.5 text-[10px] font-bold tracking-widest text-ink-muted uppercase">{section.label}</h3>
            <ul className="grid grid-cols-4 gap-2">
              {section.items.map(item => (
                <li key={item.href}>
                  <Tile item={item} onClick={() => ref.current?.close()} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </dialog>
  )
}

/**
 * Ikon menu di dalam <Link>: berdenyut selama halaman tujuan dimuat, supaya ketukan langsung
 * terasa. Ukurannya tetap, jadi tidak menggeser tata letak.
 */
function NavIcon({ icon: Icon, className, strokeWidth }: { icon: LucideIcon; className: string; strokeWidth?: number }) {
  const { pending } = useLinkStatus()
  return (
    <Icon
      className={`${className} transition-opacity ${pending ? 'opacity-40 motion-safe:animate-pulse' : ''}`}
      strokeWidth={strokeWidth}
      aria-hidden="true"
    />
  )
}
