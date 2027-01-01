'use client'

import { ArrowRightLeft, ChefHat, Gift, LayoutGrid, Minus, Pencil, Percent, Plus, Printer, ShoppingBag, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { cashierError } from '@/lib/cashier'
import { checkIdentity, clampPax, type IdentityMode } from '@/lib/customer'
import type { ChargeRow } from '@/lib/charges'
import { formatTime, type PairedDevice } from '@/lib/devices'
import { formatAmount, formatRupiah, parsePrice } from '@/lib/menu'
import { basePriceOn, outletPriceOn, specialPriceOn, type PriceChange } from '@/lib/prices'
import type { PaymentKind } from '@/lib/payment-methods'
import {
  addLine,
  billNumber,
  cartTotals,
  discountLabel,
  isAdjusted,
  lineModifiers,
  lineName,
  linePrice,
  lineUnitPrice,
  modifierProblem,
  orderTypeName,
  quickCash,
  replaceLine,
  searchItems,
  settle,
  type CartLine,
  type DiscountInput,
  type ModifierGroup,
  type OrderType,
  type SaleChannel,
  type SellItem,
  withinLimit,
  unsentQtyByItem,
} from '@/lib/sale'
import {
  billIds,
  chargeRowOf,
  keptOrders,
  kitchenEntries,
  kitchenItems,
  kitchenTickets,
  markStationPrinted,
  openOrders,
  pendingMerges,
  planMerge,
  planMove,
  rejectedKitchen,
  sentCart,
  sentLines,
  tableCharges,
  ticketLines,
  unsellableDrafts,
  type DiningTable,
  type KitchenMeta,
  type LocalTableOrder,
  type TableArea,
  type TableChangeMeta,
} from '@/lib/table-order'
import { getValue, setValue } from '@/lib/offline-db'
import { serverOrSaved } from '@/lib/saved-first'
import { nextQueue, nextSeq, pendingEntries, type Entry, type LocalShift, type SaleMeta } from '@/lib/outbox'
import { browserClient } from '@/lib/supabase/browser'
import type { RefundOption } from '@/lib/void'
import { newId } from '@/lib/id'
import { asPaper, withPaper, type PaperMm, type PrintDocument } from '@/lib/printing/escpos'
import { orderTag, seatProblem, tableState, type Seating, type TableState, type Unseated } from '@/lib/seating'
import { kitchenDocuments, receiptDocument, type OrderKitchen, type Receipt, type ReceiptHeader } from '@/lib/receipt'
import { AdjustSheet, type Adjustment, type ComplimentType } from './adjust'
import { afterPrint, printDocs, printJobs, ticketsToPrint, type PrintJob, type PrintState } from './print'
import { canDirect, hasLanBridge, isWindowsApp } from '@/lib/printing/lan'
import { resolveStation, stationGroups, stationLabel } from '@/lib/stations'
import { Sheet } from './sheet'
import { KitchenList, TableBoard, TableSheet, UnseatedList, printKitchen } from './tables'
import { useSeating } from './seating'
import { useWaiterInbox, WaiterButton, WaiterSheet } from './waiter-inbox'
import { waiterLines, waiterProblem, type WaiterOrder } from '@/lib/waiter-order'
import { actionNotice, billOfTable, deviceTables, planTableAction, type ActionPlan, type TableAction } from '@/lib/waiter-table'
import type { PosMode } from '@/lib/pos-mode'
import { sendCommand, type Outbox } from './use-outbox'
import { useSplashReady } from '@/components/splash-gate'

interface TypeSetting {
  order_type: OrderType
  enabled: boolean
  queue_number: boolean
  service_charge: boolean
}

interface Method {
  id: string
  name: string
  kind: PaymentKind
}

interface SaleData {
  categories: { id: string; name: string }[]
  items: Map<string, SellItem>
  types: TypeSetting[]
  channels: SaleChannel[]
  methods: Method[]
  charges: ChargeRow
  complimentTypes: ComplimentType[]
  /** Batas diskon tanpa persetujuan di outlet ini, basis poin. */
  discountFreeBps: number
  /** Menu aktif yang tidak tampil: kategorinya nonaktif, atau ditandai tidak tersedia di outlet ini. */
  hidden: { inactiveCategory: number; unavailable: number }
  areas: TableArea[]
  tables: DiningTable[]
  /** Printer LAN per stall (Tahap K2): id stall ke alamat IP. */
  printers: Record<string, string>
  /** Lebar kertas per stall: id stall ke 58 atau 80. */
  papers: Record<string, PaperMm>
}

interface Done extends PrintState {
  bill_number: string
  queue_number: number | null
  total: number
  change: number
  cash_rounding: number
  /** Tersimpan di tablet, belum terkirim. */
  pending: boolean
  price_mismatch?: boolean
  /** Struk yang dicetak, untuk Cetak Ulang. */
  receipt?: PrintDocument
  /**
   * Tiket dapur pesanan langsung. Dicetak lewat tombol setelah struk disobek: Chrome Android
   * hanya membuka RawBT sesaat setelah layar disentuh, jadi cetak berjeda otomatis tidak bisa.
   */
  kitchen?: { key: string; name: string | null; doc: PrintDocument }[]
  kitchenSent?: boolean
  /** Meja yang dipilih saat bayar; problem bila server tidak bisa memasangkannya. */
  seat?: { table: string; problem: string | null }
  /** Makan di Tempat tanpa meja: masuk daftar Belum Dapat Meja. */
  unseated?: boolean
}

const orderTypes: OrderType[] = ['dine_in', 'takeaway', 'online']

type Raw = unknown[]

/** Semua metode bayar usaha dari salinan di tablet, untuk void. Index 10: payment_methods di fetchRaw. */
export async function cachedMethods(device: PairedDevice): Promise<RefundOption[]> {
  const raw = await getValue<Raw>(`sale:${device.device_id}`).catch(() => undefined)
  return ((raw?.[10] as Method[] | undefined) ?? []).map(m => ({ method_id: m.id, name: m.name, kind: m.kind }))
}

/** Data menu dan pengaturan dari server, dalam bentuk mentah agar bisa disimpan di tablet. */
async function fetchRaw(device: PairedDevice, retry: boolean): Promise<Raw> {
  const supabase = browserClient()
  const b = device.business_id
  const o = device.outlet_id
  const r = await withTimeout(Promise.all([
    supabase.from('menu_categories').select('id, name').eq('business_id', b).eq('active', true).order('position').order('name').retry(retry),
    supabase.from('menu_items').select('id, category_id, name, price').eq('business_id', b).eq('active', true).order('name').retry(retry),
    supabase.from('outlet_menu_items').select('menu_item_id, price, available, station_id').eq('outlet_id', o).retry(retry),
    supabase.from('modifier_groups').select('id, name, min_select, max_select').eq('business_id', b).eq('active', true).retry(retry),
    supabase.from('modifiers').select('id, group_id, name, extra_price').eq('business_id', b).eq('active', true).order('position').order('name').retry(retry),
    supabase.from('item_modifier_groups').select('menu_item_id, group_id').eq('business_id', b).order('position').retry(retry),
    supabase.from('order_type_settings').select('order_type, enabled, queue_number, service_charge').eq('outlet_id', o).retry(retry),
    supabase.from('sales_channels').select('id, name, markup_bps, rounding_step').eq('business_id', b).order('name').retry(retry),
    supabase.from('outlet_sales_channels').select('channel_id').eq('outlet_id', o).retry(retry),
    supabase.from('channel_item_prices').select('channel_id, menu_item_id, price').eq('business_id', b).retry(retry),
    supabase.from('payment_methods').select('id, name, kind').eq('business_id', b).retry(retry),
    supabase.from('outlet_payment_methods').select('method_id').eq('outlet_id', o).retry(retry),
    supabase.from('charge_settings').select('*').eq('outlet_id', o).single().retry(retry),
    supabase.from('compliment_types').select('id, name').eq('business_id', b).eq('active', true).order('name').retry(retry),
    supabase.from('table_areas').select('id, name').eq('outlet_id', o).order('name').retry(retry),
    supabase.from('dining_tables').select('id, name, area_id').eq('outlet_id', o).eq('active', true).order('name').retry(retry),
    // Tahap K1: stall cetak CO di outlet ini.
    // Semua kolom: printer_ip (Tahap K2) ikut bila sudah ada di database.
    supabase.from('stations').select('*').eq('outlet_id', o).eq('active', true).order('position').order('name').retry(retry),
    supabase.from('outlet_category_stations').select('category_id, station_id').eq('outlet_id', o).retry(retry),
    // Tahap H1: jadwal harga jual (dasar, outlet ini, dan kanal). Harga dihitung menurut tanggal hari bisnis shift.
    supabase.from('menu_price_changes').select('menu_item_id, level, outlet_id, channel_id, price, valid_from').eq('business_id', b).retry(retry),
  ]))
  const failed = r.find(x => x.error)
  if (failed?.error) throw failed.error
  return r.map(x => x.data)
}

function withTimeout<T>(promise: PromiseLike<T>, ms = 8_000): Promise<T> {
  return Promise.race([Promise.resolve(promise), new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))])
}

interface Loaded {
  data: SaleData
  /** Dari salinan di tablet karena tidak tersambung. */
  cached: boolean
  /** Nomor struk dan antrean berikutnya menurut server (1 bila tidak diketahui). */
  serverSeq: number
  serverQueue: number
}

/** Muat dari server dan simpan salinannya; bila tidak tersambung, pakai salinan terakhir. */
async function loadSaleData(device: PairedDevice, shift: LocalShift): Promise<Loaded> {
  const key = `sale:${device.device_id}`
  const saved = await getValue<Raw>(key).catch(() => undefined)
  // Jawaban yang datang terlambat tetap disimpan untuk muat berikutnya.
  const result = await serverOrSaved(saved, async retry => {
    const fresh = await fetchRaw(device, retry)
    await setValue(key, fresh).catch(() => undefined)
    return fresh
  })
  const cached = 'saved' in result
  const raw = 'saved' in result ? result.saved : result.fresh
  let serverSeq = 1
  let serverQueue = 1
  if (!cached && shift.synced) {
    // Lewat server, karena tabel penjualan hanya terbaca dengan izin Lihat Penjualan.
    try {
      const { data, error } = await browserClient()
        .rpc('next_sale_numbers', { device_token: device.token })
        .abortSignal(AbortSignal.timeout(8_000))
      if (!error && data) {
        serverSeq = (data as { next_seq: number }).next_seq
        serverQueue = (data as { next_queue: number }).next_queue
      }
    } catch {
      // Tanpa nomor server: nomor dari antrean tablet.
    }
  }
  return { data: buildSaleData(raw, shift.business_date, device.outlet_id), cached, serverSeq, serverQueue }
}

/** Menu kosong di POS: sebutkan sebabnya supaya bisa dibereskan di back office. */
function EmptyMenu({ hidden }: { hidden: SaleData['hidden'] }) {
  return (
    <div className="card small space-y-1">
      <p className="font-semibold">Belum ada menu yang bisa dijual di outlet ini</p>
      {hidden.inactiveCategory > 0 && (
        <p className="text-ink-muted">
          {hidden.inactiveCategory} menu aktif tidak tampil karena kategorinya nonaktif. Aktifkan kategorinya di back office: Daftar
          Menu, Ubah Menu, lalu Kelola Kategori di pilihan Kategori.
        </p>
      )}
      {hidden.unavailable > 0 && (
        <p className="text-ink-muted">
          {hidden.unavailable} menu ditandai tidak tersedia di outlet ini. Ubah di back office: Outlet, tab Menu.
        </p>
      )}
      {hidden.inactiveCategory === 0 && hidden.unavailable === 0 && (
        <p className="text-ink-muted">Belum ada menu aktif. Tambahkan di back office lewat Daftar Menu.</p>
      )}
    </div>
  )
}

/** Harga khusus kanal pada tanggal itu: harga awal ditimpa jadwal; yang kosong tidak punya harga khusus. */
function specialPrices(
  initial: { channel_id: string; menu_item_id: string; price: number }[],
  schedule: PriceChange[],
  channel: string,
  date: string,
): Record<string, number> {
  const ids = new Set([
    ...initial.filter(s => s.channel_id === channel).map(s => s.menu_item_id),
    ...schedule.filter(c => c.level === 'channel' && c.channel_id === channel).map(c => c.menu_item_id),
  ])
  const out: Record<string, number> = {}
  for (const item of ids) {
    const start = initial.find(s => s.channel_id === channel && s.menu_item_id === item)?.price ?? null
    const price = specialPriceOn(schedule, item, channel, date, start)
    if (price !== null) out[item] = price
  }
  return out
}

function buildSaleData(raw: Raw, priceDate: string, outletId: string): SaleData {
  const [cats, menu, outletMenu, groups, mods, links, types, channels, outletChannels, specials, methods, outletMethods, charges, complimentTypes, areas, tables, stations, categoryStations, priceChanges] =
    raw as [
      { id: string; name: string }[],
      { id: string; category_id: string; name: string; price: number }[],
      { menu_item_id: string; price: number | null; available: boolean; station_id?: string | null }[],
      { id: string; name: string; min_select: number; max_select: number }[],
      { id: string; group_id: string; name: string; extra_price: number }[],
      { menu_item_id: string; group_id: string }[],
      TypeSetting[],
      { id: string; name: string; markup_bps: number; rounding_step: number }[],
      { channel_id: string }[],
      { channel_id: string; menu_item_id: string; price: number }[],
      Method[],
      { method_id: string }[],
      ChargeRow & { discount_free_bps?: number },
      // Salinan lama di tablet belum punya jenis compliment.
      ComplimentType[] | undefined,
      // Salinan lama di tablet belum punya meja.
      TableArea[] | undefined,
      DiningTable[] | undefined,
      // Salinan lama di tablet belum punya stall: satu tiket tanpa nama stall.
      { id: string; name: string; printer_ip?: string | null; paper_mm?: number }[] | undefined,
      { category_id: string; station_id: string }[] | undefined,
      // Salinan lama di tablet belum punya jadwal harga: harga awal saja.
      PriceChange[] | undefined,
    ]

  // Sama dengan aturan server: kategori aktif, menu aktif, tidak dimatikan di outlet.
  const activeCategory = new Set(cats.map(c => c.id))
  const outletRow = new Map(outletMenu.map(m => [m.menu_item_id, m]))
  const groupDef = new Map<string, ModifierGroup>(
    groups.map(g => [g.id, { ...g, modifiers: mods.filter(m => m.group_id === g.id).map(({ id, name, extra_price }) => ({ id, name, extra_price })) }]),
  )
  const schedule = priceChanges ?? []
  const items = new Map<string, SellItem>()
  const categoryStation = new Map((categoryStations ?? []).map(c => [c.category_id, c.station_id]))
  for (const m of menu) {
    const row = outletRow.get(m.id)
    if (!activeCategory.has(m.category_id) || row?.available === false) continue
    const station = resolveStation(stations ?? [], categoryStation, { category_id: m.category_id, station_id: row?.station_id })
    items.set(m.id, {
      id: m.id,
      category_id: m.category_id,
      name: m.name,
      price: outletPriceOn(schedule, m.id, outletId, priceDate, row?.price ?? null) ?? basePriceOn(schedule, m.id, priceDate, m.price),
      groups: links.filter(l => l.menu_item_id === m.id).flatMap(l => groupDef.get(l.group_id) ?? []),
      ...(station ? { station: { id: station.id, name: station.name } } : {}),
    })
  }
  const hidden = {
    inactiveCategory: menu.filter(m => !activeCategory.has(m.category_id)).length,
    unavailable: menu.filter(m => activeCategory.has(m.category_id) && outletRow.get(m.id)?.available === false).length,
  }
  const onChannels = new Set(outletChannels.map(c => c.channel_id))
  const onMethods = new Set(outletMethods.map(m => m.method_id))
  const kindOrder: PaymentKind[] = ['cash', 'qris', 'transfer', 'card', 'other']
  return {
    categories: cats.filter(c => [...items.values()].some(i => i.category_id === c.id)),
    items,
    types: orderTypes.flatMap(t => types.filter(s => s.order_type === t && s.enabled)),
    channels: channels
      .filter(c => onChannels.has(c.id))
      .map(c => ({
        ...c,
        special: specialPrices(specials, schedule, c.id, priceDate),
      })),
    methods: methods
      .filter(m => m.kind === 'cash' || (m.kind !== 'channel' && onMethods.has(m.id)))
      .sort((a, b) => kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind) || a.name.localeCompare(b.name, 'id')),
    charges,
    complimentTypes: complimentTypes ?? [],
    discountFreeBps: charges.discount_free_bps ?? 0,
    hidden,
    areas: areas ?? [],
    printers: Object.fromEntries((stations ?? []).flatMap(st => (st.printer_ip ? [[st.id, st.printer_ip] as const] : []))),
    papers: Object.fromEntries((stations ?? []).map(st => [st.id, asPaper(st.paper_mm)])),
    tables: (tables ?? []).sort((a, b) => a.name.localeCompare(b.name, 'id', { numeric: true })),
  }
}

const tablesKey = (device: PairedDevice) => `tables:${device.device_id}`
/** ID aksi meja dari HP pelayan yang sudah diterapkan di tablet ini. */
const actionsKey = (device: PairedDevice) => `waiter-actions:${device.device_id}`

/** Layar lebar (tablet mendatar, monitor): keranjang tampil di samping menu, bukan di panel. */
const wideQuery = '(min-width: 1024px)'
/**
 * Tinggi keranjang samping mengikuti ruang yang tersisa di layar, supaya tombol Bayar terlihat
 * tanpa menggulir: posisinya di bawah kepala halaman, lalu menempel di atas saat digulir.
 */
function fitToScreen(aside: HTMLElement | null) {
  if (!aside) return
  const fit = () => {
    aside.style.maxHeight = `${window.innerHeight - Math.max(aside.getBoundingClientRect().top, 16) - 16}px`
  }
  const observer = new ResizeObserver(fit)
  observer.observe(document.body)
  window.addEventListener('scroll', fit, { passive: true })
  window.addEventListener('resize', fit)
  fit()
  return () => {
    observer.disconnect()
    window.removeEventListener('scroll', fit)
    window.removeEventListener('resize', fit)
  }
}

function useWide() {
  return useSyncExternalStore(
    change => {
      const query = window.matchMedia(wideQuery)
      query.addEventListener('change', change)
      return () => query.removeEventListener('change', change)
    },
    () => window.matchMedia(wideQuery).matches,
    () => false,
  )
}

/** Panel bawah layar untuk pilihan tambahan, keranjang, dan bayar. */
function Qty({ value, onChange, min = 1 }: { value: number; onChange: (n: number) => void; min?: number }) {
  return (
    <div className="flex items-center gap-2">
      <button type="button" className="btn btn-icon" onClick={() => onChange(Math.max(min, value - 1))} aria-label="Kurangi">
        <Minus className="size-4" />
      </button>
      <span className="w-8 text-center font-mono text-lg">{value}</span>
      <button type="button" className="btn btn-icon" onClick={() => onChange(Math.min(999, value + 1))} aria-label="Tambah">
        <Plus className="size-4" />
      </button>
    </div>
  )
}

export function SaleScreen({
  device,
  shift,
  userId,
  can,
  outbox,
  header,
  timezone,
  receiptHead,
  identityMode,
  posMode,
  receiptPrinter,
  receiptPaper = 58,
}: {
  device: PairedDevice
  shift: LocalShift
  userId: string
  timezone: string
  /** Kepala struk: nama usaha, outlet, dan kasir. */
  receiptHead: { business: string; outlet: string; cashier: string; header?: ReceiptHeader }
  /** Izin kasir sendiri untuk diskon dan compliment. */
  can: { discount: boolean; compliment: boolean }
  /** Aturan identitas pelanggan usaha: isian nama PIC dan nomor HP di layar Bayar. */
  identityMode: IdentityMode
  /** Mode POS outlet (tahap M1). Mode Sederhana: tanpa meja, jadi semua fitur meja dan HP pelayan tidak tampil. */
  posMode: PosMode
  receiptPrinter?: string
  receiptPaper?: PaperMm
  outbox: Outbox
  header: ReactNode
}) {
  const [data, setData] = useState<SaleData | null>(null)
  const [cachedData, setCachedData] = useState(false)
  const [server, setServer] = useState({ seq: 1, queue: 1 })
  const [loadError, setLoadError] = useState('')
  const [category, setCategory] = useState('')
  const [query, setQuery] = useState('')
  const wide = useWide()
  const [orderType, setOrderType] = useState<OrderType>('dine_in')
  const [channelId, setChannelId] = useState('')
  const [channelRef, setChannelRef] = useState('')
  // Nama pelanggan atau nomor meja untuk pesanan langsung; dicetak di struk dan tiket dapur.
  const [customer, setCustomer] = useState('')
  // Jumlah tamu pesanan langsung Makan di Tempat; pesanan meja menyimpannya di tagihan meja.
  const [walkPax, setWalkPax] = useState(1)
  // Identitas pelanggan (bila diaktifkan usaha): diisi sebelum Selesaikan.
  const [picName, setPicName] = useState('')
  const [phone, setPhone] = useState('')
  const [cart, setCart] = useState<CartLine[]>([])
  // Ketukan menu terakhir: "+N" sebentar di tombol menu itu (seq membuat animasinya diulang).
  const [added, setAdded] = useState<{ itemId: string; qty: number; seq: number } | null>(null)
  useEffect(() => {
    if (!added) return
    const timer = setTimeout(() => setAdded(null), 400)
    return () => clearTimeout(timer)
  }, [added])
  // editKey: baris keranjang yang sedang diubah pilihannya; tanpa itu, baris baru.
  const [picking, setPicking] = useState<{ item: SellItem; selected: string[]; qty: number; note: string; editKey?: string } | null>(null)
  const [pickError, setPickError] = useState('')
  const [view, setView] = useState<'menu' | 'cart' | 'pay'>('menu')
  const [nonCash, setNonCash] = useState<Record<string, string>>({})
  const [tendered, setTendered] = useState('')
  const [saleId, setSaleId] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [done, setDone] = useState<Done | null>(null)
  const [orderDiscount, setOrderDiscount] = useState<DiscountInput | null>(null)
  const [adjusting, setAdjusting] = useState<{ line: string } | 'order' | null>(null)
  const [notice, setNotice] = useState('')
  // Meja: daftar pesanan meja di tablet, tampilan Meja, dan meja yang sedang dibuka.
  const [orders, setOrders] = useState<LocalTableOrder[] | null>(null)
  const [board, setBoard] = useState(false)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [walkCart, setWalkCart] = useState<CartLine[]>([])
  const [now, setNow] = useState(() => new Date())
  // Tempat duduk: status meja dari server, pasangkan pesanan ke meja, dan meja pilihan saat bayar.
  const seating = useSeating(device.outlet_id, Boolean(data && data.tables.length > 0), `seating:${device.device_id}`)
  const [assigning, setAssigning] = useState<Unseated | null>(null)
  const [tableSheet, setTableSheet] = useState<{ table: DiningTable; state: TableState; join?: boolean } | null>(null)
  const [seatMessage, setSeatMessage] = useState('')
  const [seatBusy, setSeatBusy] = useState(false)
  const [seatPick, setSeatPick] = useState<{ table: DiningTable; join: boolean } | null>(null)
  const [seatConfirm, setSeatConfirm] = useState<DiningTable | null>(null)
  // Pindah atau gabung meja: pesanan yang dipindah, dan konfirmasi meja tujuannya.
  const [relocate, setRelocate] = useState<string | null>(null)
  const [relocConfirm, setRelocConfirm] = useState<{ table: DiningTable; state: TableState; into?: LocalTableOrder } | null>(null)
  // Pesanan dari HP pelayan: daftar yang menunggu, dan pesanan yang sedang diterima.
  // Meja yang terbuka di tablet dilaporkan bersama pertanyaan ke server (HP pelayan melihatnya).
  const ordersRef = useRef<LocalTableOrder[] | null>(null)
  ordersRef.current = orders
  const inbox = useWaiterInbox(device, Boolean(shift.synced && data && data.tables.length > 0), () => deviceTables(ordersRef.current ?? []))
  // Aksi meja dari HP pelayan: diterapkan otomatis satu per satu (lihat applyActions).
  const applyRef = useRef<(() => void) | null>(null)
  const applyingRef = useRef(false)
  const handledRef = useRef<Set<string> | null>(null)
  const [waiterOpen, setWaiterOpen] = useState(false)
  const [waiterBusy, setWaiterBusy] = useState<string | null>(null)
  const [waiterMessage, setWaiterMessage] = useState<{ id: string; text: string } | null>(null)

  const load = useCallback(async () => {
    setLoadError('')
    try {
      const loaded = await loadSaleData(device, shift)
      // Mode Sederhana: daftar meja dikosongkan, jadi papan meja, pilih meja saat bayar, tempat duduk,
      // dan pesanan HP pelayan tidak tampil (semuanya hanya aktif bila outlet punya meja).
      const next = posMode === 'simple' ? { ...loaded.data, tables: [], areas: [] } : loaded.data
      setData(next)
      setCachedData(loaded.cached)
      setServer({ seq: loaded.serverSeq, queue: loaded.serverQueue })
      setCategory(c => (next.categories.some(x => x.id === c) ? c : (next.categories[0]?.id ?? '')))
      setOrderType(t => (next.types.some(x => x.order_type === t) ? t : (next.types[0]?.order_type ?? 'dine_in')))
      setChannelId(c => (next.channels.some(x => x.id === c) ? c : (next.channels[0]?.id ?? '')))
    } catch (error) {
      setLoadError(cashierError(error as { code?: string; message: string }))
    }
    // Muat ulang saat shift berganti atau buka shift terkirim (nomor dari server jadi tersedia).
  }, [device, shift.id, shift.synced, posMode])

  useEffect(() => {
    void load()
  }, [load])

  // Pesanan meja di tablet.
  useEffect(() => {
    let alive = true
    void getValue<LocalTableOrder[]>(tablesKey(device))
      .catch(() => undefined)
      .then(list => {
        if (!alive) return
        const kept = keptOrders(list ?? [], new Date())
        setOrders(kept)
        if (list && kept.length !== list.length) void setValue(tablesKey(device), kept).catch(() => undefined)
      })
    return () => {
      alive = false
    }
  }, [device])

  // Aksi meja yang sudah diterapkan tetapi belum sempat dilaporkan (jaringan putus): jangan diterapkan dua kali.
  useEffect(() => {
    let alive = true
    void getValue<string[]>(actionsKey(device))
      .catch(() => undefined)
      .then(list => {
        if (alive) handledRef.current = new Set(list ?? [])
      })
    return () => {
      alive = false
    }
  }, [device])

  useEffect(() => {
    if (inbox.actions.length) applyRef.current?.()
  }, [inbox.actions])

  // Lama meja terbuka diperbarui tiap menit.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(timer)
  }, [])

  const saveOrders = useCallback(
    (update: (list: LocalTableOrder[]) => LocalTableOrder[]) => {
      setOrders(current => {
        const next = update(current ?? [])
        void setValue(tablesKey(device), next).catch(() => undefined)
        return next
      })
    },
    [device],
  )

  const order = activeId ? (orders?.find(o => o.id === activeId && o.status === 'open') ?? null) : null
  const relocating = relocate ? (orders?.find(o => o.id === relocate && o.status === 'open') ?? null) : null
  const entries = outbox.entries ?? []
  const activeIds = useMemo(() => (activeId ? billIds(orders ?? [], activeId) : []), [orders, activeId])
  const sent = useMemo(() => sentCart(sentLines(outbox.entries ?? [], activeIds)), [outbox.entries, activeIds])

  // Item meja yang terkirim berubah (kiriman baru, atau harga dari server): perbarui baris terkunci.
  // Diskon dan compliment pada baris yang tidak berubah tetap dipertahankan.
  useEffect(() => {
    if (!activeId) return
    setCart(current => {
      const old = new Map(current.filter(l => l.locked).map(l => [l.key, l]))
      const same = sent.length === old.size && sent.every(l => old.get(l.key)?.qty === l.qty)
      if (same) return current
      return [
        ...sent.map(l => {
          const prev = old.get(l.key)
          return prev && prev.qty === l.qty ? { ...l, discount: prev.discount, compliment: prev.compliment } : l
        }),
        ...current.filter(l => !l.locked),
      ]
    })
  }, [sent, activeId])

  // Item meja yang belum dikirim disimpan di tablet setiap berubah.
  useEffect(() => {
    if (!activeId) return
    const drafts = cart.filter(l => !l.locked).map(({ discount: _d, compliment: _c, ...l }) => l)
    saveOrders(list => {
      const target = list.find(o => o.id === activeId)
      if (!target || JSON.stringify(target.drafts) === JSON.stringify(drafts)) return list
      return list.map(o => (o.id === activeId ? { ...o, drafts } : o))
    })
  }, [cart, activeId, saveOrders])

  const kind: OrderType = order ? 'dine_in' : orderType
  const pax = order ? clampPax(order.pax ?? 1) : walkPax
  function changePax(next: number) {
    const value = clampPax(next)
    if (!order) return setWalkPax(value)
    const id = order.id
    saveOrders(list => list.map(o => (o.id === id ? { ...o, pax: value } : o)))
  }
  const typeSetting = data?.types.find(t => t.order_type === kind)
  const channel = kind === 'online' ? (data?.channels.find(c => c.id === channelId) ?? null) : null
  const chargeRow = order ? chargeRowOf(order.charges) : data?.charges
  const freeBps = order ? order.charges.discount_free_bps : (data?.discountFreeBps ?? 0)
  const totals = useMemo(
    () =>
      data && chargeRow
        ? cartTotals(cart, data.items, chargeRow, order ? true : (typeSetting?.service_charge ?? false), channel, orderDiscount)
        : null,
    [cart, data, chargeRow, order, typeSetting, channel, orderDiscount],
  )
  const open = useMemo(() => openOrders(orders ?? []), [orders])
  const seatOn = Boolean(seating.board) && !seating.denied
  const seats = useMemo(() => new Map<string, Seating>((seating.board?.seatings ?? []).map(x => [x.table_id, x])), [seating.board])
  const localIds = useMemo(() => new Set((orders ?? []).map(o => o.id)), [orders])
  const openIds = useMemo(() => new Set([...open.values()].map(o => o.id)), [open])
  const stateOf = useCallback(
    (t: DiningTable) => tableState(open.get(t.id), seats.get(t.id), localIds, openIds),
    [open, seats, localIds, openIds],
  )
  // Total sementara tiap meja terbuka (terkirim dan belum dikirim), untuk daftar meja.
  const tableTotals = useMemo(() => {
    const out = new Map<string, number>()
    if (!data) return out
    for (const o of open.values()) {
      const lines = [...sentCart(sentLines(outbox.entries ?? [], billIds(orders ?? [], o.id))), ...o.drafts]
      out.set(o.id, cartTotals(lines, data.items, chargeRowOf(o.charges), true, null)?.total ?? 0)
    }
    return out
  }, [open, orders, data, outbox.entries])
  const count = cart.reduce((sum, l) => sum + l.qty, 0)
  const unsent = unsentQtyByItem(cart)

  // Keranjang berubah: penjualan baru (ID baru), pembayaran diisi ulang.
  useEffect(() => {
    setSaleId('')
  }, [cart, orderType, channelId, orderDiscount, activeId])

  // Pesanan berubah setelah diskon pesanan diberikan: diskon yang tidak lagi sah dihapus,
  // termasuk yang semula dalam batas outlet tetapi kini melebihinya.
  useEffect(() => {
    if (!orderDiscount || !totals || !data) return
    const gone = totals.orderBase === 0 || totals.orderDiscount <= 0
    const overLimit = orderDiscount.approval.by === 'limit' && !withinLimit(totals.orderDiscount, totals.orderBase, freeBps)
    if (gone || overLimit) {
      setOrderDiscount(null)
      setNotice(
        gone
          ? 'Diskon pesanan dihapus karena tidak ada lagi yang bisa didiskon.'
          : 'Diskon pesanan dihapus karena pesanan berubah dan diskonnya melebihi batas tanpa persetujuan. Beri ulang bila perlu.',
      )
    }
  }, [totals, orderDiscount, data, freeBps])

  // Splash POS menunggu menu dan pesanan meja termuat (atau gagal dengan pesan).
  useSplashReady(Boolean(data && orders) || Boolean(loadError))

  if (loadError) {
    return (
      <main className="page space-y-4">
        {header}
        <div className="card space-y-3">
          <p className="text-error">{loadError}</p>
          <button type="button" className="btn btn-block btn-lg" onClick={() => void load()}>
            Coba Lagi
          </button>
        </div>
      </main>
    )
  }
  if (!data || !orders) {
    return (
      <main className="page space-y-4">
        {header}
        <p className="small text-ink-muted">Memuat menu…</p>
      </main>
    )
  }

  const items = [...data.items.values()]

  function tapItem(item: SellItem) {
    if (item.groups.length === 0) {
      setCart(c => addLine(c, { itemId: item.id, modifierIds: [], qty: 1, note: '' }))
      showAdded(item.id, 1)
      return
    }
    // Pilihan wajib tunggal yang hanya punya satu opsi langsung terpilih.
    const preset = item.groups.flatMap(g => (g.min_select === 1 && g.modifiers.length === 1 ? [g.modifiers[0]!.id] : []))
    setPickError('')
    setPicking({ item, selected: preset, qty: 1, note: '' })
  }

  function toggleModifier(group: ModifierGroup, id: string) {
    if (!picking) return
    const inGroup = group.modifiers.map(m => m.id)
    let selected = picking.selected
    if (selected.includes(id)) selected = selected.filter(x => x !== id)
    else if (group.max_select === 1) selected = [...selected.filter(x => !inGroup.includes(x)), id]
    else if (selected.filter(x => inGroup.includes(x)).length < group.max_select) selected = [...selected, id]
    setPicking({ ...picking, selected })
  }

  function addPicked() {
    if (!picking) return
    const problem = modifierProblem(picking.item.groups, picking.selected)
    if (problem) {
      setPickError(problem)
      return
    }
    const line = { itemId: picking.item.id, modifierIds: picking.selected, qty: picking.qty, note: picking.note }
    const editKey = picking.editKey
    setCart(c => (editKey ? replaceLine(c, editKey, line) : addLine(c, line)))
    if (!editKey) showAdded(line.itemId, line.qty)
    setPicking(null)
  }

  function showAdded(itemId: string, qty: number) {
    setAdded(a => ({ itemId, qty, seq: (a?.seq ?? 0) + 1 }))
  }

  /** Buka lagi pilihan baris yang belum dikirim dan belum didiskon, untuk diubah. */
  function editLine(line: CartLine) {
    const item = data?.items.get(line.itemId)
    if (!item || line.locked || isAdjusted(line)) return
    setPickError('')
    setPicking({ item, selected: [...line.modifierIds], qty: line.qty, note: line.note, editKey: line.key })
  }

  function setQty(key: string, qty: number) {
    setNotice('')
    const next = qty <= 0 ? cart.filter(l => l.key !== key) : cart.map(l => (l.key === key ? { ...l, qty } : l))
    setCart(next)
    if (!next.length) setOrderDiscount(null)
  }

  const online = kind === 'online'
  const adjusted = cart.some(isAdjusted) || orderDiscount !== null
  const drafts = cart.filter(l => !l.locked)
  const tableKitchen = order ? kitchenEntries(entries, activeIds) : []
  const tableRejected = order ? rejectedKitchen(entries, activeIds) : []
  const dineIn = data.types.find(t => t.order_type === 'dine_in')

  /** Ketuk meja di papan: buka pesanannya, pasangkan pesanan yang belum dapat meja, atau aksi meja. */
  function pickTable(table: DiningTable, state: TableState) {
    setSeatMessage('')
    if (relocate) return relocateTo(table, state)
    if (assigning) {
      if (state === 'free') void assignTo(table, false)
      else setTableSheet({ table, state, join: state !== 'cleaning' })
      return
    }
    if (state === 'open' && !open.get(table.id)) {
      // Meja yang digabung: buka tagihan meja utamanya.
      const main = orders?.find(o => o.id === seats.get(table.id)?.open_table_order_id && o.status === 'open')
      if (main) return openTable(table, main)
    }
    if (state === 'free' || state === 'open') openTable(table)
    else setTableSheet({ table, state })
  }

  /** Mulai pindah atau gabung: pilih meja tujuan di daftar meja. */
  function startRelocate() {
    if (!order) return
    const id = order.id
    leaveTable()
    setAssigning(null)
    setRelocate(id)
  }

  /** Meja tujuan dipilih: gabung bila meja itu punya tagihan terbuka di tablet ini, selain itu pindah. */
  function relocateTo(table: DiningTable, state: TableState) {
    const from = orders?.find(o => o.id === relocate && o.status === 'open')
    if (!from) return setRelocate(null)
    if (table.id === from.table_id) return setNotice('Pilih meja lain.')
    const seat = seats.get(table.id)
    const into = open.get(table.id) ?? orders?.find(o => o.id === seat?.open_table_order_id && o.status === 'open')
    if (state === 'open' && into) {
      if (into.id === from.id) return setNotice('Meja ini sudah bagian dari tagihan yang sama.')
      return setRelocConfirm({ table, state, into })
    }
    if (state === 'billed') return setNotice(`Tagihan Meja ${table.name} dibuka di perangkat kasir lain. Gabung dari perangkat itu.`)
    if (state === 'free') return void changeTable(from, table)
    setRelocConfirm({ table, state })
  }

  /** Kirim perintah meja; bila ditolak server, tablet tidak diubah dan pesan server dikembalikan. */
  async function sendTableChange(request: Record<string, unknown> | null, meta: TableChangeMeta): Promise<string | null> {
    if (!request) return null
    if (pendingEntries(outbox.entries ?? []).length === 0 && shift.synced) {
      const result = await sendCommand(device, 'table', request)
      if (result.ok) {
        outbox.setReachable(true)
        await outbox.enqueue({ kind: 'table', shift_id: shift.id, payload: request, meta, status: 'sent', result: result.data })
        return null
      }
      if (result.kind === 'rejected') return result.message
      outbox.setReachable(false)
    }
    await outbox.enqueue({ kind: 'table', shift_id: shift.id, payload: request, meta })
    return null
  }

  /** Pindah meja, atau gabung bila `into` diisi. Mengembalikan pesan hasil, atau kesalahan. */
  async function relocateBill(from: LocalTableOrder, table: DiningTable, into?: LocalTableOrder): Promise<{ error: string } | { done: string }> {
    if (into) {
      const plan = planMerge(orders ?? [], entries, from.id, into.id, new Date())
      if (!plan) return { error: `Meja ${from.table_name} tidak bisa digabung ke Meja ${into.table_name}.` }
      const error = await sendTableChange(plan.request, plan.meta)
      if (error) return { error }
      saveOrders(() => plan.orders)
      return { done: `Tagihan Meja ${plan.from.table_name} digabung ke Meja ${plan.into.table_name}. Bayar dari Meja ${plan.into.table_name}.` }
    }
    const plan = planMove(from, entries, table)
    const error = await sendTableChange(plan.request, plan.meta)
    if (error) return { error }
    saveOrders(list => list.map(o => (o.id === from.id ? plan.moved : o)))
    return { done: `Meja ${from.table_name} pindah ke Meja ${table.name}.` }
  }

  async function changeTable(from: LocalTableOrder, table: DiningTable, into?: LocalTableOrder) {
    setSeatBusy(true)
    try {
      const result = await relocateBill(from, table, into)
      if ('error' in result) return setNotice(result.error)
      setNotice(result.done)
      setRelocate(null)
      setRelocConfirm(null)
      void seating.refresh()
    } finally {
      setSeatBusy(false)
    }
  }

  /** Terapkan satu aksi meja dari HP pelayan; mengembalikan kesalahan atau null. */
  async function applyPlan(plan: Exclude<ActionPlan, { ok: false }>): Promise<string | null> {
    if (!data || !dineIn) return 'Menu kasir belum termuat.'
    switch (plan.kind) {
      case 'seat': {
        const created: LocalTableOrder = {
          id: newId(),
          table_id: plan.table.id,
          table_name: plan.table.name,
          opened_at: new Date().toISOString(),
          charges: tableCharges(data.charges, dineIn.service_charge, data.discountFreeBps),
          drafts: [],
          status: 'open',
          pax: plan.pax,
        }
        saveOrders(list => [...list, created])
        return null
      }
      case 'pax': {
        const id = plan.order.id
        saveOrders(list => list.map(o => (o.id === id ? { ...o, pax: plan.pax } : o)))
        return null
      }
      case 'move':
      case 'merge': {
        const result =
          plan.kind === 'move'
            ? await relocateBill(plan.order, plan.to)
            : await relocateBill(plan.from, data.tables.find(t => t.id === plan.into.table_id)!, plan.into)
        if ('error' in result) return result.error
        void seating.refresh()
        return null
      }
    }
  }

  /**
   * Aksi meja dari HP pelayan, diterapkan tanpa ketukan kasir. Satu aksi yang berhasil per
   * putaran (keadaan meja berubah); sisanya diproses pada pembaruan berikutnya. Ditunda selama
   * kasir sedang mengirim atau mengubah meja.
   */
  async function applyActions() {
    const handled = handledRef.current
    if (applyingRef.current || !handled || !data || !orders || busy || seatBusy || waiterBusy) return
    applyingRef.current = true
    try {
      for (const a of inbox.actions as TableAction[]) {
        if (handled.has(a.id)) {
          await inbox.finish(a.id, true, '')
          continue
        }
        const plan = planTableAction(a, {
          tables: data.tables,
          orders,
          seats,
          stateOf,
          activeIds,
          paying: view === 'pay',
          queueBusy: !shift.synced || pendingEntries(outbox.entries ?? []).length > 0,
          dineIn: Boolean(dineIn),
        })
        const error = plan.ok ? await applyPlan(plan) : plan.reason
        if (error) {
          await inbox.finish(a.id, false, error)
          continue
        }
        handled.add(a.id)
        void setValue(actionsKey(device), [...handled].slice(-200)).catch(() => undefined)
        setNotice(actionNotice(a))
        await inbox.finish(a.id, true, '')
        void inbox.refresh()
        break
      }
    } finally {
      applyingRef.current = false
    }
  }
  applyRef.current = () => void applyActions()

  /** Pasangkan pesanan yang belum dapat meja ke meja ini. */
  async function assignTo(table: DiningTable, join: boolean) {
    if (!assigning) return
    setSeatBusy(true)
    const target = assigning
    const error = await seating.act('seat_order', { target_order: target.order_id, target_table: table.id, join_occupied: join })
    setSeatBusy(false)
    if (error) {
      setSeatMessage(error)
      if (!tableSheet) setNotice(error)
      return
    }
    setAssigning(null)
    setTableSheet(null)
    setNotice(`${orderTag(target)} duduk di Meja ${table.name}.`)
  }

  /** Pelanggan Pulang atau Meja Siap. */
  async function tableAction(fn: 'leave_table' | 'table_ready', table: DiningTable) {
    setSeatBusy(true)
    const error = await seating.act(fn, { target_table: table.id })
    setSeatBusy(false)
    if (error) return setSeatMessage(error)
    setTableSheet(null)
    setNotice(fn === 'leave_table' ? `Meja ${table.name} perlu dibersihkan.` : `Meja ${table.name} siap dipakai.`)
  }

  /** Buka meja: kosong jadi pesanan baru di tablet (server baru tahu saat Kirim ke Dapur). */
  function openTable(table: DiningTable, existing?: LocalTableOrder) {
    if (!data) return
    let target = existing ?? open.get(table.id)
    if (!target) {
      if (!dineIn) {
        setNotice('Makan di Tempat tidak aktif di outlet ini, jadi meja tidak bisa dibuka.')
        return
      }
      target = {
        id: newId(),
        table_id: table.id,
        table_name: table.name,
        opened_at: new Date().toISOString(),
        charges: tableCharges(data.charges, dineIn.service_charge, data.discountFreeBps),
        drafts: [],
        status: 'open',
        pax: 1,
      }
      const created = target
      saveOrders(list => [...list, created])
    }
    setNotice('')
    setMessage('')
    if (!activeId) setWalkCart(cart)
    setOrderDiscount(null)
    setCart([...sentCart(sentLines(entries, billIds(orders ?? [], target.id))), ...target.drafts])
    setActiveId(target.id)
    setBoard(false)
    setTableSheet(null)
    setView('menu')
  }

  /** Kembali ke daftar meja; isi meja tetap tersimpan di tablet. */
  function leaveTable(toBoard = true) {
    setActiveId(null)
    setCart(walkCart)
    setWalkCart([])
    setOrderDiscount(null)
    setMessage('')
    setView('menu')
    setBoard(toBoard)
  }

  /** Meja yang belum pernah dikirim ke dapur boleh ditutup tanpa bayar. */
  function closeEmptyTable() {
    if (!order || tableKitchen.length > 0) return
    const id = order.id
    saveOrders(list => list.filter(o => o.id !== id))
    leaveTable()
  }

  // Tahap K2: printer LAN hanya untuk Mode Lengkap, dan hanya terpakai di aplikasi Android.
  const receiptIp = posMode === 'full' ? receiptPrinter : undefined
  const stationIp = (key: string) => (posMode === 'full' ? data?.printers[key] : undefined)
  // Tiket tanpa stall keluar di printer struk, jadi ikut lebar kertasnya.
  const stationPaper = (key: string) => data?.papers?.[key] ?? receiptPaper

  /** Cetak tiket dapur meja. Yang sampai di printer LAN langsung ditandai sudah tercetak. */
  async function printTickets(entry: Entry, key?: string) {
    const tickets = kitchenTickets(entry, timezone, key)
    const { sent, failed } = await printJobs(tickets.map(t => ({ doc: withPaper(t.doc, stationPaper(t.key)), key: t.key, ip: stationIp(t.key), name: stationLabel(t.name) })))
    if (failed.length) {
      const names = tickets.filter(t => failed.some(j => j.key === t.key)).map(t => stationLabel(t.name))
      setMessage(`Printer ${names.join(' dan ')} tidak menjawab. Periksa printer, lalu cetak lagi${isWindowsApp() ? '' : ' atau lewat RawBT'}.`)
    }
    if (!sent.length) return
    // Baca ulang: tanda tercetak bisa berubah selagi mengirim.
    const latest = (await outbox.reload()).find(e => e.key === entry.key) ?? entry
    const stations = stationGroups(ticketLines(latest)).map(g => g.key)
    const before = latest.meta as KitchenMeta
    if (before.printed) return
    const meta = sent.reduce((m, job) => (m.printed ? m : markStationPrinted(m, stations, job.key!)), before)
    if (meta.printed && meta.waiter_order_id) inbox.markPrinted(meta.waiter_order_id)
    await outbox.annotate(latest, meta)
  }

  /** Cetak struk dan tiket pesanan langsung dari layar Lunas. */
  async function printFromDone(done: Pick<Done, 'receipt' | 'kitchen'>, parts: { receipt?: boolean; kitchen?: NonNullable<Done['kitchen']> }) {
    const jobs: (PrintJob & { name: string })[] = [
      ...(parts.receipt && done.receipt ? [{ doc: done.receipt, ip: receiptIp, name: 'Struk' }] : []),
      ...(parts.kitchen ?? []).map(k => ({ doc: k.doc, key: k.key, ip: stationIp(k.key), name: stationLabel(k.name) })),
    ]
    const same = (current: Done | null) => current !== null && current.receipt === done.receipt
    const lan = jobs.some(j => canDirect(j.ip))
    if (lan) setDone(current => (same(current) ? { ...current!, printing: true } : current))
    const result = await printJobs(jobs)
    const failed = jobs.filter(j => result.failed.includes(j))
    if (failed.length) setMessage(`Printer ${failed.map(f => f.name).join(' dan ')} tidak menjawab. Periksa printer, lalu cetak ulang.`)
    setDone(current => (same(current) ? afterPrint(current!, jobs, result) : current))
  }

  async function sendKitchen() {
    if (!order || !data) return
    setMessage('')
    const gone = unsellableDrafts(drafts, data.items)
    if (gone.length) return setMessage('Ada menu yang sudah tidak dijual. Hapus dulu dari pesanan.')
    const { payload, lines } = kitchenItems(drafts, data.items)
    if (!payload.length) return
    const sentAt = new Date().toISOString()
    const ticket = {
      id: newId(),
      shift_id: shift.id,
      cashier_id: userId,
      sent_at: sentAt,
      table_order: { id: order.id, table_id: order.table_id, opened_at: order.opened_at, charges: order.charges },
      items: payload,
    }
    const meta: KitchenMeta = {
      table_order_id: order.id,
      table_name: order.table_name,
      lines,
      sent_at: sentAt,
      sent_by_name: receiptHead.cashier || undefined,
      printed: false,
      pax: clampPax(order.pax ?? 1),
    }
    setBusy(true)
    try {
      let saved
      if (pendingEntries(outbox.entries ?? []).length === 0 && shift.synced) {
        const result = await sendCommand(device, 'kitchen', ticket)
        if (result.ok) {
          outbox.setReachable(true)
          saved = await outbox.enqueue({ kind: 'kitchen', shift_id: shift.id, payload: ticket, meta, status: 'sent', result: result.data })
        } else if (result.kind === 'rejected') {
          setMessage(result.message)
          if (/Muat ulang/.test(result.message)) void load()
          return
        } else {
          outbox.setReachable(false)
        }
      }
      // Tidak tersambung: simpan di tablet, kirim nanti. Tiket tetap bisa dicetak sekarang.
      saved ??= await outbox.enqueue({ kind: 'kitchen', shift_id: shift.id, payload: { ...ticket, offline: true }, meta })
      setCart(c => c.filter(l => l.locked))
      void printTickets(saved)
      // Meja yang digabung sebelum tagihan ini tercatat di server: kirim gabungnya sekarang.
      const merges = pendingMerges(orders ?? [], order.id, order.table_name)
      for (const m of merges) await outbox.enqueue({ kind: 'table', shift_id: shift.id, payload: m.request, meta: m.meta })
      if (merges.length) {
        const linked = new Set(merges.map(m => m.id))
        saveOrders(list => list.map(o => (linked.has(o.id) ? { ...o, linked: true } : o)))
      }
      void seating.refresh()
    } finally {
      setBusy(false)
    }
  }

  /**
   * Terima dan Cetak pesanan pelayan: buka meja di tablet bila perlu (dengan jumlah tamu dari
   * pelayan), kirim isinya ke dapur, lalu cetak tiketnya. Hanya saat tersambung dan antrean
   * tablet kosong, supaya pesanan tidak diterima dua kali dari dua tablet.
   */
  async function acceptWaiter(w: WaiterOrder): Promise<string | null> {
    if (!data) return null
    if (!shift.synced || pendingEntries(outbox.entries ?? []).length > 0) {
      return 'Antrean tablet belum terkirim. Tunggu tersambung, lalu terima lagi.'
    }
    const table = data.tables.find(t => t.id === w.table_id)
    if (!table) return `Meja ${w.table_name} tidak ada di tablet ini. Muat ulang menu dan meja.`
    const problem = waiterProblem(w.items, data.items)
    if (problem) return problem
    const state = stateOf(table)
    if (state === 'billed') return `Tagihan Meja ${table.name} dibuka di perangkat kasir lain. Terima dari perangkat itu.`
    let target = billOfTable(orders ?? [], seats, table.id)
    const created = !target
    if (!target) {
      if (!dineIn) return 'Makan di Tempat tidak aktif di outlet ini, jadi meja tidak bisa dibuka.'
      target = {
        id: newId(),
        table_id: table.id,
        table_name: table.name,
        opened_at: new Date().toISOString(),
        charges: tableCharges(data.charges, dineIn.service_charge, data.discountFreeBps),
        drafts: [],
        status: 'open',
        pax: clampPax(w.pax ?? 1),
      }
    }
    const { payload, lines } = kitchenItems(waiterLines(w.items), data.items)
    const sentAt = new Date().toISOString()
    const ticket = {
      id: newId(),
      shift_id: shift.id,
      cashier_id: userId,
      sent_at: sentAt,
      table_order: { id: target.id, table_id: target.table_id, opened_at: target.opened_at, charges: target.charges },
      items: payload,
      waiter_order_id: w.id,
    }
    const meta: KitchenMeta = {
      table_order_id: target.id,
      table_name: target.table_name,
      lines,
      sent_at: sentAt,
      // Tiket dapur menyebut pelayan yang mencatat pesanan.
      sent_by_name: w.waiter_name || receiptHead.cashier || undefined,
      printed: false,
      waiter_order_id: w.id,
      pax: clampPax(target.pax ?? 1),
    }
    const result = await sendCommand(device, 'kitchen', ticket)
    if (!result.ok) {
      if (result.kind === 'rejected') {
        void inbox.refresh()
        return result.message
      }
      outbox.setReachable(false)
      return 'Tidak tersambung. Pesanan belum diterima; coba lagi.'
    }
    outbox.setReachable(true)
    if (created) {
      const added = target
      saveOrders(list => [...list, added])
    }
    const saved = await outbox.enqueue({ kind: 'kitchen', shift_id: shift.id, payload: ticket, meta, status: 'sent', result: result.data })
    inbox.drop(w.id)
    void printTickets(saved)
    const merges = pendingMerges(orders ?? [], target.id, target.table_name)
    for (const m of merges) await outbox.enqueue({ kind: 'table', shift_id: shift.id, payload: m.request, meta: m.meta })
    if (merges.length) {
      const linked = new Set(merges.map(m => m.id))
      saveOrders(list => list.map(o => (linked.has(o.id) ? { ...o, linked: true } : o)))
    }
    void seating.refresh()
    setNotice(`Pesanan Meja ${table.name} diterima dan dikirim ke dapur. Tandai Sudah Tercetak di tiket meja bila tiket sudah keluar.`)
    return null
  }

  async function onAcceptWaiter(w: WaiterOrder) {
    setWaiterBusy(w.id)
    setWaiterMessage(null)
    try {
      const error = await acceptWaiter(w)
      if (error) setWaiterMessage({ id: w.id, text: error })
    } finally {
      setWaiterBusy(null)
    }
  }

  async function onRejectWaiter(w: WaiterOrder, reason: string) {
    setWaiterBusy(w.id)
    setWaiterMessage(null)
    const error = await inbox.reject(w, reason)
    setWaiterBusy(null)
    if (error) setWaiterMessage({ id: w.id, text: error })
  }

  const waiterBar = (
    <>
      <WaiterButton count={inbox.orders.length} onOpen={() => setWaiterOpen(true)} />
      {waiterOpen && (
        <WaiterSheet
          orders={inbox.orders}
          timezone={timezone}
          busy={waiterBusy}
          message={waiterMessage}
          onAccept={o => void onAcceptWaiter(o)}
          onReject={(o, reason) => void onRejectWaiter(o, reason)}
          onClose={() => {
            setWaiterOpen(false)
            setWaiterMessage(null)
          }}
        />
      )}
    </>
  )

  function clearAdjustments() {
    setCart(c => c.map(({ discount: _d, compliment: _c, ...l }) => l))
    setOrderDiscount(null)
  }

  function applyLine(key: string, adjustment: Adjustment) {
    setNotice('')
    setCart(c =>
      c.map(l => {
        if (l.key !== key) return l
        const { discount: _d, compliment: _c, ...plain } = l
        return { ...plain, ...(adjustment ?? {}) }
      }),
    )
    setAdjusting(null)
  }

  function applyOrder(adjustment: Adjustment) {
    setNotice('')
    if (adjustment && 'compliment' in adjustment) {
      // Compliment seluruh pesanan: setiap baris jadi compliment, diskon lain dilepas.
      setCart(c => c.map(({ discount: _d, compliment: _c, ...l }) => ({ ...l, compliment: adjustment.compliment })))
      setOrderDiscount(null)
    } else {
      setOrderDiscount(adjustment?.discount ?? null)
    }
    setAdjusting(null)
  }

  function openPay() {
    if (!totals) return
    if (totals.problem) return
    if (order && (drafts.length > 0 || tableRejected.length > 0)) return
    if (online && adjusted) return
    setMessage('')
    setNonCash({})
    setTendered('')
    setSaleId(id => id || newId())
    setView('pay')
  }

  const nonCashSum = Object.values(nonCash).reduce((sum, v) => sum + (parsePrice(v) ?? 0), 0)
  const tenderedValue = parsePrice(tendered) ?? 0
  const settlement = totals ? settle(totals.total, nonCashSum, data.charges.cash_rounding_step, tenderedValue) : null
  // Tunai bisa dinonaktifkan per outlet; sisa tagihan lalu harus dibayar non-tunai.
  const cashOn = data.charges.cash_enabled !== false

  function toggleMethod(m: Method) {
    if (!totals) return
    if (m.kind === 'cash') return
    setNonCash(current => {
      if (m.id in current) {
        const { [m.id]: _, ...rest } = current
        return rest
      }
      const used = Object.values(current).reduce((sum, v) => sum + (parsePrice(v) ?? 0), 0)
      return { ...current, [m.id]: formatAmount(Math.max(0, totals.total - used)) }
    })
  }

  async function submit() {
    if (!totals || !settlement || !data || !chargeRow || (!typeSetting && !order)) return
    setMessage('')
    if (kind === 'online') {
      if (!channel) return setMessage('Pilih kanal online.')
      if (!channelRef.trim()) return setMessage('Isi nomor pesanan dari aplikasi kanal.')
    } else {
      if (settlement.overpaid) return setMessage('Non-tunai melebihi total. Non-tunai dibayar persis, tanpa kembalian.')
      if (Object.values(nonCash).some(v => !parsePrice(v))) return setMessage('Isi jumlah untuk setiap metode non-tunai.')
      if (!cashOn && settlement.remainder > 0)
        return setMessage(`Tunai tidak aktif di outlet ini. Sisa ${formatRupiah(settlement.remainder)} dibayar non-tunai.`)
      if (settlement.short > 0) return setMessage(`Uang tunai kurang ${formatRupiah(settlement.short)}.`)
    }
    const entries = outbox.entries ?? []
    const seq = nextSeq(entries, shift.business_date, server.seq)
    // Pesanan meja tidak memakai nomor antrean: nama meja yang tercetak.
    const queue = !order && typeSetting?.queue_number ? nextQueue(entries, shift.business_date, server.queue) : null
    const cash = data.methods.find(m => m.kind === 'cash')
    const payments =
      kind === 'online'
        ? []
        : [
            ...Object.entries(nonCash).map(([method_id, v]) => ({ method_id, amount: parsePrice(v) })),
            ...(cash && cashOn && settlement.remainder > 0 && (settlement.cashDue > 0 || tenderedValue > 0)
              ? [{ method_id: cash.id, tendered: tenderedValue }]
              : []),
          ]
    const identity = checkIdentity(identityMode, picName, phone)
    if (!identity.ok) return setMessage(identity.error)
    const customerLabel = order ? '' : customer.trim()
    // Meja pilihan saat bayar, hanya untuk pesanan langsung Makan di Tempat.
    const seatTo = !order && kind === 'dine_in' && seatOn ? seatPick : null
    const c = data.charges
    const service = c.service_enabled && Boolean(typeSetting?.service_charge)
    const orderedAt = new Date().toISOString()
    // Harga dan pengaturan saat transaksi ikut dikirim; dipakai server bila penjualan ini terkirim susulan.
    const sale = {
      id: saleId,
      shift_id: shift.id,
      cashier_id: userId,
      ordered_at: order ? order.opened_at : orderedAt,
      ...(order ? { table_order_id: order.id, paid_at: orderedAt } : {}),
      order_type: kind,
      receipt_seq: seq,
      queue_number: queue,
      channel_id: channel?.id ?? null,
      channel_order_ref: kind === 'online' ? channelRef.trim() : null,
      customer_label: customerLabel || null,
      // Jumlah tamu hanya untuk Makan di Tempat; server mencatat 1 untuk jenis lain.
      ...(kind === 'dine_in' ? { pax } : {}),
      ...(identity.pic_name ? { pic_name: identity.pic_name } : {}),
      ...(identity.customer_phone ? { customer_phone: identity.customer_phone } : {}),
      ...(identity.identity_refused ? { identity_refused: true } : {}),
      ...(seatTo ? { seat_table_id: seatTo.table.id, seat_join: seatTo.join } : {}),
      items: cart.map(l => {
        const item = data.items.get(l.itemId)
        return {
          menu_item_id: l.itemId,
          qty: l.qty,
          modifiers: l.modifierIds,
          note: l.note || null,
          unit_price: lineUnitPrice(item, l, channel),
          modifier_prices: Object.fromEntries(lineModifiers(item, l).map(m => [m.id, m.extra_price])),
          ...(l.discount ? { discount: l.discount } : {}),
          ...(l.compliment ? { compliment: l.compliment } : {}),
        }
      }),
      ...(orderDiscount ? { order_discount: orderDiscount } : {}),
      payments,
      expected_total: totals.total,
      charges: order ? order.charges : {
        tax_bps: c.tax_enabled ? c.tax_bps : 0,
        tax_included: c.tax_enabled && c.tax_included,
        service_bps: service ? c.service_bps : 0,
        service_included: service && c.service_included,
        service_taxable: c.service_taxable,
        cash_rounding_step: c.cash_rounding_step,
        discount_free_bps: data.discountFreeBps,
        // Jenis pajak ikut salinan, supaya penjualan susulan tercatat dengan jenis yang berlaku di tablet.
        ...(c.tax_type ? { tax_type: c.tax_type } : {}),
      },
    }
    const meta: SaleMeta = {
      bill_number: billNumber(device.outlet_code, device.number, shift.business_date, seq),
      business_date: shift.business_date,
      seq,
      queue_number: queue,
      total: totals.total,
      cash: online ? 0 : settlement.cashDue,
      change: online ? 0 : settlement.change,
      cash_rounding: online ? 0 : settlement.rounding,
      label: order ? `Meja ${order.table_name}` : online && channel ? channel.name : orderTypeName[kind],
      payment: online
        ? (channel?.name ?? 'Kanal')
        : [
            ...Object.keys(nonCash).map(id => data.methods.find(m => m.id === id)?.name ?? ''),
            ...(settlement.cashDue > 0 ? [cash?.name ?? 'Tunai'] : []),
          ].join(' + ') || 'Tanpa Bayar',
      ordered_at: orderedAt,
      item_names: cart.map(l => lineName(data.items.get(l.itemId), l)),
      discount: totals.discount,
      compliment: totals.complimentValue,
    }
    // Struk dan, untuk pesanan langsung, tiket dapur: disusun dari keranjang sebelum dikosongkan.
    const receipt: Omit<Receipt, 'billNumber' | 'pending'> = {
      ...receiptHead,
      at: orderedAt,
      timeZone: timezone,
      label: meta.label,
      customer: customerLabel || null,
      queueNumber: queue,
      channelRef: kind === 'online' ? channelRef.trim() : null,
      lines: cart.map(l => {
        const item = data.items.get(l.itemId)
        return {
          name: lineName(item, l),
          qty: l.qty,
          unitPrice: linePrice(item, l, channel),
          modifiers: lineModifiers(item, l).map(m => m.name),
          note: l.note || null,
          discount: totals.lines[l.key]?.discount ?? 0,
          ...(l.discount ? { discountLabel: discountLabel(l.discount) } : {}),
          compliment: Boolean(l.compliment),
        }
      }),
      totals,
      orderDiscount: totals.orderDiscount,
      ...(orderDiscount ? { orderDiscountLabel: discountLabel(orderDiscount) } : {}),
      serviceIncluded: sale.charges.service_included,
      taxIncluded: sale.charges.tax_included,
      cashRounding: online ? 0 : settlement.rounding,
      payments: online
        ? totals.total > 0
          ? [{ name: channel?.name ?? 'Kanal', amount: totals.total }]
          : []
        : [
            ...Object.entries(nonCash).map(([id, v]) => ({ name: data.methods.find(m => m.id === id)?.name ?? 'Non-Tunai', amount: parsePrice(v) ?? 0 })),
            ...(settlement.remainder > 0 && (settlement.cashDue > 0 || tenderedValue > 0) ? [{ name: cash?.name ?? 'Tunai', amount: tenderedValue }] : []),
          ],
      change: online ? 0 : settlement.change,
    }
    // Disimpan untuk Cetak Ulang di Riwayat. Kepala struk (berisi logo) dipasang lagi saat mencetak.
    meta.receipt = { ...receipt, header: undefined }
    // Meja sudah mengirim tiket dapurnya sendiri saat Kirim ke Dapur.
    const kitchen: Omit<OrderKitchen, 'billNumber'> | null = order
      ? null
      : {
          customer: customerLabel || null,
          queueNumber: queue,
          label: seatTo ? `${meta.label} · Meja ${seatTo.table.name}` : meta.label,
          channelRef: kind === 'online' ? channelRef.trim() || null : null,
          at: orderedAt,
          timeZone: timezone,
          lines: receipt.lines.map(({ name, qty, modifiers, note }, i) => {
            const station = data.items.get(cart[i]!.itemId)?.station
            return { name, qty, modifiers, note, ...(station ? { station_id: station.id, station_name: station.name } : {}) }
          }),
          pax: kind === 'dine_in' ? pax : null,
          cashier: receiptHead.cashier || null,
        }
    const finish = (done: Done) => {
      const doc = withPaper(receiptDocument({ ...receipt, billNumber: done.bill_number, pending: done.pending }), receiptPaper)
      const ticket =
        kitchen && kitchenDocuments({ ...kitchen, billNumber: done.bill_number }).map(k => ({ ...k, doc: withPaper(k.doc, stationPaper(k.key)) }))
      const seatInfo = seatTo ? { seat: { table: seatTo.table.name, problem: done.pending ? null : seatProblem(done.seat?.problem, seatTo.table.name) } } : {}
      const unseated = !order && kind === 'dine_in' && seatOn && (!seatTo || Boolean(seatInfo.seat?.problem))
      setDone({ ...done, ...seatInfo, unseated, receipt: doc, ...(ticket ? { kitchen: ticket, kitchenSent: false } : {}) })
      // Struk selalu; tiket dapur hanya yang bisa dikirim langsung, sisanya lewat tombol seperti biasa.
      const auto = (ticket ?? []).filter(k => canDirect(stationIp(k.key)))
      void printFromDone({ receipt: doc, kitchen: ticket ?? undefined }, { receipt: true, kitchen: auto })
      setSeatPick(null)
      setSeatConfirm(null)
      void seating.refresh()
      if (order) {
        const id = order.id
        const closedAt = new Date().toISOString()
        saveOrders(list => list.map(o => (o.id === id ? { ...o, status: 'paid', drafts: [], closed_at: closedAt } : o)))
        setActiveId(null)
        setCart(walkCart)
        setWalkCart([])
        setBoard(true)
      } else {
        setCart([])
      }
      setOrderDiscount(null)
      setNotice('')
      setQuery('')
      setChannelRef('')
      setCustomer('')
      setWalkPax(1)
      setPicName('')
      setPhone('')
      setView('menu')
    }
    setBusy(true)
    try {
      // Tersambung dan antrean kosong: kirim langsung, supaya kesalahan bisa langsung diperbaiki kasir.
      if (pendingEntries(outbox.entries ?? []).length === 0 && shift.synced) {
        const result = await sendCommand(device, 'sale', sale)
        if (result.ok) {
          outbox.setReachable(true)
          await outbox.enqueue({ kind: 'sale', shift_id: shift.id, payload: sale, meta, status: 'sent', result: result.data })
          const { seat, ...r } = result.data as unknown as Omit<Done, 'pending' | 'seat'> & { seat?: string | null }
          // Hasil mentah server (seated, joined, occupied, ...) dibawa lewat seat.problem, diterjemahkan di finish.
          return finish({ ...r, pending: false, ...(seat ? { seat: { table: '', problem: seat } } : {}) })
        }
        if (result.kind === 'rejected') {
          setMessage(result.message)
          // Nomor struk atau antrean bentrok, atau menu berubah: muat ulang agar angka segar.
          if (/sudah dipakai|Muat ulang/.test(result.message)) void load()
          // Meja sudah dibayar di server (misalnya dari kiriman sebelumnya): tandai lunas di tablet.
          if (order && /sudah dibayar/.test(result.message)) {
            const id = order.id
            saveOrders(list => list.map(o => (o.id === id ? { ...o, status: 'paid', closed_at: new Date().toISOString() } : o)))
            leaveTable()
          }
          return
        }
        outbox.setReachable(false)
      }
      // Tidak tersambung: simpan di tablet, kirim nanti.
      await outbox.enqueue({ kind: 'sale', shift_id: shift.id, payload: { ...sale, offline: true }, meta })
      finish({ bill_number: meta.bill_number, queue_number: queue, total: meta.total, change: meta.change, cash_rounding: meta.cash_rounding, pending: true })
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <main className="page space-y-4">
        {header}
        {/* Dipadatkan supaya Pesanan Baru terlihat tanpa menggulir di HP. */}
        <section className="card space-y-3 text-center">
          {/* Centang tergambar sekali per transaksi; kembalian tetap tampil seketika. */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <svg className="done-check" viewBox="0 0 48 48" width="28" height="28" aria-hidden="true">
              <circle cx="24" cy="24" r="22" />
              <path d="M14 25l7 7 13-15" pathLength={1} />
            </svg>
            <span className="tag tag-ok">Lunas</span>
            {done.pending && <span className="tag">Tersimpan di Tablet</span>}
            <span className="font-mono text-sm text-ink-muted">{done.bill_number}</span>
          </div>
          {done.queue_number && (
            <p>
              Nomor Antrean <span className="block text-5xl font-bold">{done.queue_number}</span>
            </p>
          )}
          {done.seat && !done.seat.problem && (
            <p>
              Duduk di <span className="font-semibold">Meja {done.seat.table}</span>
              {done.pending && <span className="small block text-ink-muted">Status meja diperbarui saat penjualan terkirim.</span>}
            </p>
          )}
          {done.seat?.problem && <p className="small rounded-md border border-line bg-surface-200 px-3 py-2">{done.seat.problem}</p>}
          {done.unseated && !done.seat && (
            <p className="small text-ink-muted">Belum dapat meja. Pasangkan saat mengantar dari tab Meja, daftar Belum Dapat Meja.</p>
          )}
          <dl className="flex items-end justify-between gap-3 text-left">
            <div>
              <dt className="small text-ink-muted">Total</dt>
              <dd className="font-mono">{formatRupiah(done.total)}</dd>
              {done.cash_rounding !== 0 && <dd className="small font-mono text-ink-muted">Pembulatan −{formatRupiah(-done.cash_rounding)}</dd>}
            </div>
            <div className="text-right">
              <dt className="small text-ink-muted">Kembalian</dt>
              <dd className="font-mono text-3xl font-bold">{formatRupiah(done.change)}</dd>
            </div>
          </dl>
          {done.pending && (
            <p className="small text-ink-muted">Belum terkirim ke server; dikirim otomatis saat tersambung. Nomor struk bisa berubah bila hari bisnis di server berbeda.</p>
          )}
          {done.kitchen && done.kitchen.length > 0 && !done.kitchenSent && (
            <p role="status" className="small text-ink-muted">Sobek struknya, lalu cetak tiket dapur.</p>
          )}
          {done.printFailed && (
            <div role="alert" className="space-y-2">
              <p className="small text-error">
                Printer {done.printFailed.map(f => f.name).join(' dan ')} tidak menjawab.
              </p>
              {!isWindowsApp() && (
                <button type="button" className="btn btn-block" onClick={() => printDocs(done.printFailed!.map(f => f.doc))}>
                  Cetak lewat RawBT
                </button>
              )}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            {done.receipt && (
              <button
                type="button"
                className={`btn btn-block ${done.kitchen && done.kitchen.length > 0 ? '' : 'col-span-2'}`}
                disabled={done.printing}
                onClick={() => void printFromDone(done, { receipt: true })}
              >
                <Printer className="size-4" />
                Cetak Ulang Struk
              </button>
            )}
            {done.kitchen && done.kitchen.length > 0 && (
              <button
                type="button"
                className={`btn btn-block ${done.receipt ? '' : 'col-span-2'} ${done.kitchenSent ? '' : 'btn-primary'}`}
                disabled={done.printing}
                onClick={() => {
                  // Sebelum lengkap, yang sudah sampai di printer LAN tidak dicetak lagi.
                  const left = ticketsToPrint(done)
                  // RawBT tidak bisa diketahui hasilnya; bila dikirim langsung, tanda menunggu kiriman sampai.
                  if (left.every(k => !canDirect(stationIp(k.key)))) setDone({ ...done, kitchenSent: true })
                  void printFromDone(done, { kitchen: left })
                }}
              >
                <ChefHat className="size-4" />
                {done.kitchen.length > 1
                  ? `${done.kitchenSent ? 'Cetak Ulang' : 'Cetak'} ${ticketsToPrint(done).length} Tiket Dapur`
                  : done.kitchenSent
                    ? 'Cetak Ulang Tiket Dapur'
                    : 'Cetak Tiket Dapur'}
              </button>
            )}
            {done.kitchen && done.kitchen.length > 1 && (
              <div className="col-span-2 flex flex-wrap justify-center gap-2">
                {done.kitchen.map(k => (
                  <button key={k.key} type="button" className="btn" disabled={done.printing} onClick={() => void printFromDone(done, { kitchen: [k] })}>
                    <Printer className="size-4" />
                    {stationLabel(k.name)}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            className={`btn btn-block btn-lg ${done.kitchen?.length && !done.kitchenSent ? '' : 'btn-primary'}`}
            onClick={() => setDone(null)}
          >
            Pesanan Baru
          </button>
        </section>
      </main>
    )
  }

  const filled = data.tables.filter(t => !['free', 'cleaning'].includes(stateOf(t))).length
  const unseated = seatOn ? (seating.board?.unseated ?? []) : []
  const tabs = data.tables.length > 0 && !order && (
    <div className="flex gap-2" role="tablist" aria-label="Cara Berjualan">
      <button type="button" role="tab" aria-selected={!board} className={`btn flex-1 ${!board ? 'btn-primary' : ''}`} onClick={() => setBoard(false)}>
        <ShoppingBag className="size-4" />
        Pesanan Langsung
      </button>
      <button type="button" role="tab" aria-selected={board} className={`btn flex-1 ${board ? 'btn-primary' : ''}`} onClick={() => setBoard(true)}>
        <LayoutGrid className="size-4" />
        Meja{filled > 0 ? ` · ${filled} Terisi` : ''}
      </button>
    </div>
  )
  const cachedNote = cachedData && (
    <p className="small -mt-2 text-ink-muted">Menu dan harga dari salinan terakhir di tablet; disegarkan saat tersambung.</p>
  )

  if (board && !order) {
    return (
      <main className="page space-y-4 md:max-w-6xl">
        {header}
        {cachedNote}
        {waiterBar}
        {tabs}
        {notice && (
          <p role="status" className="small rounded-md border border-line bg-surface-200 px-3 py-2">
            {notice}
          </p>
        )}
        {seatOn && seating.stale && seating.at && (
          <p className="small -mt-2 text-ink-muted">
            Status meja dari salinan terakhir ({formatTime(seating.at, timezone)}); belum diperbarui karena tidak tersambung.
          </p>
        )}
        <UnseatedList
          orders={unseated}
          assigning={assigning?.order_id ?? null}
          onAssign={o => {
            setNotice('')
            setRelocate(null)
            setAssigning(a => (a?.order_id === o.order_id ? null : o))
          }}
        />
        {relocating && (
          <div className="flex items-center justify-between gap-3 rounded-md border border-brand bg-surface-300 px-3 py-2">
            <p className="small">
              Ketuk meja tujuan untuk <span className="font-semibold">Meja {relocating.table_name}</span>. Meja yang tagihannya masih terbuka akan
              digabung.
            </p>
            <button type="button" className="btn shrink-0" onClick={() => setRelocate(null)} disabled={seatBusy}>
              Batal
            </button>
          </div>
        )}
        {assigning && (
          <div className="flex items-center justify-between gap-3 rounded-md border border-brand bg-surface-300 px-3 py-2">
            <p className="small">
              Ketuk meja untuk <span className="font-semibold">{orderTag(assigning)}</span>.
            </p>
            <button type="button" className="btn shrink-0" onClick={() => setAssigning(null)} disabled={seatBusy}>
              Batal
            </button>
          </div>
        )}
        <TableBoard
          areas={data.areas}
          tables={data.tables}
          open={open}
          totals={tableTotals}
          now={now}
          seats={seats}
          localIds={localIds}
          onPick={pickTable}
        />
        {tableSheet && (
          <TableSheet
            table={tableSheet.table}
            state={tableSheet.state}
            seat={seats.get(tableSheet.table.id)}
            assigning={assigning}
            join={Boolean(tableSheet.join)}
            busy={seatBusy}
            message={seatMessage}
            timezone={timezone}
            atCashier
            onClose={() => {
              setTableSheet(null)
              setSeatMessage('')
            }}
            onJoin={() => void assignTo(tableSheet.table, true)}
            onLeave={() => void tableAction('leave_table', tableSheet.table)}
            onReady={() => void tableAction('table_ready', tableSheet.table)}
            onAddOrder={() => openTable(tableSheet.table)}
          />
        )}
        {relocConfirm && relocating && (
          <Sheet
            title={relocConfirm.into ? 'Gabung Meja' : 'Pindah Meja'}
            onClose={() => setRelocConfirm(null)}
            footer={
              <div className="grid gap-2">
                <button
                  type="button"
                  className="btn btn-primary btn-block btn-lg"
                  disabled={seatBusy}
                  onClick={() => void changeTable(relocating, relocConfirm.table, relocConfirm.into)}
                >
                  {relocConfirm.into ? 'Gabung Tagihan' : `Pindah ke Meja ${relocConfirm.table.name}`}
                </button>
                <button type="button" className="btn btn-block btn-lg" disabled={seatBusy} onClick={() => setRelocConfirm(null)}>
                  Batal
                </button>
              </div>
            }
          >
            {relocConfirm.into ? (
              <p>
                Gabung tagihan Meja {relocating.table_name} ke Meja {relocConfirm.into.table_name}? Tagihannya dibayar sekali, dan kedua meja tetap
                terisi sampai Pelanggan Pulang.
              </p>
            ) : relocConfirm.state === 'cleaning' ? (
              <p>Meja {relocConfirm.table.name} belum ditandai siap. Pindah ke sana dan anggap sudah dibersihkan?</p>
            ) : (
              <p>
                Meja {relocConfirm.table.name} sedang terisi dan sudah bayar. Pindah ke sana? Pilih ini hanya bila rombongannya sama. Meja{' '}
                {relocating.table_name} menjadi Perlu Dibersihkan.
              </p>
            )}
          </Sheet>
        )}
      </main>
    )
  }

  const searching = query.trim() !== ''
  const shown = searching ? searchItems(items, query) : items.filter(i => i.category_id === category)
  const cartTitle = order ? `Meja ${order.table_name}` : `Pesanan · ${orderTypeName[kind]}${channel ? ` ${channel.name}` : ''}`
  const cartFooter = totals && (
      <div className="space-y-2">
        {totals.problem && (
          <p role="alert" className="small text-error">
            {totals.problem}
          </p>
        )}
        {online && adjusted && (
          <div role="alert" className="small space-y-2 text-error">
            <p>Pesanan online tidak bisa diberi diskon atau compliment.</p>
            <button type="button" className="btn btn-block" onClick={clearAdjustments}>
              Hapus Diskon dan Compliment
            </button>
          </div>
        )}
        {order && message && (
          <p role="alert" className="small text-error">
            {message}
          </p>
        )}
        {order && drafts.length > 0 ? (
          <>
            <button type="button" className="btn btn-primary btn-block btn-lg" onClick={() => void sendKitchen()} disabled={busy}>
              <ChefHat className="size-5" />
              {busy ? 'Mengirim…' : `Kirim ke Dapur · ${drafts.reduce((sum, l) => sum + l.qty, 0)} Item`}
            </button>
            <p className="small text-center text-ink-muted">Bayar setelah semua item dikirim ke dapur.</p>
          </>
        ) : order && tableRejected.length > 0 ? (
          <p className="small text-error">Ada kiriman ke dapur yang ditolak server. Bereskan di antrean sebelum meja dibayar.</p>
        ) : (
          <button
            type="button"
            className="btn btn-primary btn-block btn-lg"
            onClick={openPay}
            disabled={Boolean(totals.problem) || (online && adjusted)}
          >
            {totals.total === 0 ? 'Lanjut, Tanpa Bayar' : `Bayar ${formatRupiah(totals.total)}`}
          </button>
        )}
      </div>
  )
  const cartBody = totals && (
    <>
      {notice && (
        <p role="status" className="small rounded-md border border-line bg-surface-200 px-3 py-2">
          {notice}
        </p>
      )}
      {!order && kind === 'dine_in' && seatOn && data.tables.length > 0 && (
        <div className="space-y-2">
          <p className="font-semibold">
            Meja <span className="font-normal text-ink-muted">(opsional)</span>
          </p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Meja">
            {data.tables.map(t => {
              const state = stateOf(t)
              const picked = seatPick?.table.id === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={picked}
                  disabled={state === 'cleaning'}
                  className={`btn ${picked ? 'btn-primary' : ''} ${state !== 'free' && !picked ? 'border-dashed' : ''}`}
                  onClick={() => {
                    setSeatConfirm(null)
                    if (picked) setSeatPick(null)
                    else if (state === 'free') setSeatPick({ table: t, join: false })
                    else setSeatConfirm(t)
                  }}
                >
                  {t.name}
                  {state === 'cleaning' ? ' · Dibersihkan' : state !== 'free' ? ' · Terisi' : ''}
                </button>
              )
            })}
          </div>
          {seatConfirm && (
            <div className="flex items-center justify-between gap-3 rounded-md border border-line bg-surface-200 px-3 py-2">
              <p className="small">Meja {seatConfirm.name} sedang terisi. Gabung ke meja ini?</p>
              <div className="flex shrink-0 gap-2">
                <button type="button" className="btn" onClick={() => setSeatConfirm(null)}>
                  Batal
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    setSeatPick({ table: seatConfirm, join: true })
                    setSeatConfirm(null)
                  }}
                >
                  Gabung
                </button>
              </div>
            </div>
          )}
          <span className="hint">Kosongkan bila belum tahu; pesanan masuk Belum Dapat Meja dan dipasangkan saat diantar.</span>
        </div>
      )}
      {!order && (
        <label className="block">
          {seatOn ? 'Nama Pelanggan' : 'Nama Pelanggan / No. Meja'} <span className="font-normal text-ink-muted">(opsional)</span>
          <input
            className="field"
            value={customer}
            onChange={e => setCustomer(e.target.value)}
            maxLength={40}
            placeholder={seatOn ? 'Misalnya Budi' : 'Misalnya Budi atau Meja 5'}
            autoComplete="off"
          />
          <span className="hint">Dicetak besar di tiket dapur supaya pengantar tahu tujuan pesanan.</span>
        </label>
      )}
      {/* Panel sempit (HP): nama dan harga satu baris penuh, tombol di bawahnya. */}
      <ul className="@container divide-y divide-line">
        {cart.map(l => {
          const item = data.items.get(l.itemId)
          if (!item && !l.locked) return null
          const name = lineName(item, l)
          const mods = lineModifiers(item, l)
          const line = totals.lines[l.key]
          const locked = isAdjusted(l)
          const fixedQty = locked || Boolean(l.locked)
          return (
            <li key={l.key} className="flex flex-col gap-2 py-3 @md:flex-row @md:items-start @md:gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {name}
                  {fixedQty && <span className="font-normal text-ink-muted"> ×{l.qty}</span>}
                  {order && (l.locked ? <span className="tag ml-2 font-normal">Terkirim</span> : <span className="tag ml-2 font-normal">Belum Dikirim</span>)}
                </p>
                {mods.length > 0 && <p className="small text-ink-muted">{mods.map(m => m.name).join(', ')}</p>}
                {l.note && <p className="small italic text-ink-muted">{l.note}</p>}
                <p className="small font-mono">
                  {l.compliment || (line?.discount ?? 0) > 0 ? (
                    <>
                      <s className="text-ink-muted">{formatRupiah(line?.value ?? 0)}</s>{' '}
                      {formatRupiah(l.compliment ? 0 : (line?.value ?? 0) - (line?.discount ?? 0))}
                    </>
                  ) : (
                    formatRupiah(linePrice(item, l, channel) * l.qty)
                  )}
                </p>
                {l.discount && (
                  <p className="small mt-1">
                    <span className="tag">Diskon {discountLabel(l.discount)}</span>{' '}
                    <span className="text-ink-muted">{l.discount.reason}</span>
                  </p>
                )}
                {l.compliment && (
                  <p className="small mt-1">
                    <span className="tag">{l.compliment.type_name}</span>{' '}
                    <span className="text-ink-muted">{l.compliment.reason}</span>
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center justify-end gap-1">
                {item && !l.locked && !locked && (
                  <button
                    type="button"
                    className="btn btn-icon tip tip-left"
                    data-tip="Ubah Pilihan"
                    aria-label={`Ubah pilihan ${name}`}
                    onClick={() => editLine(l)}
                  >
                    <Pencil className="size-4" />
                  </button>
                )}
                {!online && (!order || l.locked) && (
                  <button
                    type="button"
                    className={`btn btn-icon tip tip-left ${locked ? 'btn-primary' : ''}`}
                    data-tip={locked ? 'Ubah Diskon atau Compliment' : 'Diskon atau Compliment'}
                    aria-label={`Diskon atau compliment ${name}`}
                    onClick={() => setAdjusting({ line: l.key })}
                  >
                    <Percent className="size-4" />
                  </button>
                )}
                {!l.locked && (l.qty === 1 || locked) ? (
                  <button
                    type="button"
                    className="btn btn-icon tip tip-left text-error"
                    data-tip="Hapus Item"
                    onClick={() => setQty(l.key, 0)}
                    aria-label={`Hapus ${name}`}
                  >
                    <Trash2 className="size-4" />
                  </button>
                ) : null}
                {!fixedQty && <Qty value={l.qty} onChange={qty => setQty(l.key, qty)} min={1} />}
              </div>
            </li>
          )
        })}
      </ul>
      {cart.some(isAdjusted) && (
        <p className="small text-ink-muted">Jumlah item yang sudah diberi diskon atau compliment dikunci. Hapus potongannya untuk mengubah jumlah.</p>
      )}
      {order && sent.length > 0 && (
        <p className="small text-ink-muted">Item yang sudah dikirim ke dapur tidak bisa dihapus atau diubah jumlahnya.</p>
      )}
      {!online && (
        <button type="button" className="btn btn-block" onClick={() => setAdjusting('order')}>
          {orderDiscount ? <Percent className="size-4" /> : <Gift className="size-4" />}
          {orderDiscount ? `Diskon Pesanan ${discountLabel(orderDiscount)} · Ubah` : 'Diskon atau Compliment Pesanan'}
        </button>
      )}
      <dl className="space-y-1 border-t border-line pt-3">
        {(
          [
            ['Subtotal', totals.gross],
            ...(totals.discount ? [['Diskon', -totals.discount] as const] : []),
            ...(totals.service ? [['Service', totals.service] as const] : []),
            ...(totals.tax ? [['Pajak', totals.tax] as const] : []),
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="flex justify-between">
            <dt className="text-ink-muted">{label}</dt>
            <dd className="font-mono">{value < 0 ? `−${formatRupiah(-value)}` : formatRupiah(value)}</dd>
          </div>
        ))}
        <div className="flex justify-between font-semibold">
          <dt>{order && drafts.length > 0 ? 'Total Sementara' : 'Total'}</dt>
          <dd className="font-mono">{formatRupiah(totals.total)}</dd>
        </div>
        {totals.complimentValue > 0 && (
          <div className="small flex justify-between text-ink-muted">
            <dt>Compliment (Tidak Ditagih)</dt>
            <dd className="font-mono">{formatRupiah(totals.complimentValue)}</dd>
          </div>
        )}
      </dl>
      {order && (
        <KitchenList
          entries={tableKitchen.concat(tableRejected)}
          timezone={timezone}
          onPrint={(e, key) => void printTickets(e, key)}
          onRawbt={(e, key) => (hasLanBridge() && stationIp(key) ? () => printKitchen(e, timezone, stationPaper, key) : undefined)}
          onMarkPrinted={(e, key) => {
            const meta = e.meta as KitchenMeta
            const next = markStationPrinted(meta, stationGroups(ticketLines(e)).map(g => g.key), key)
            if (next.printed && meta.waiter_order_id) inbox.markPrinted(meta.waiter_order_id)
            void outbox.annotate(e, next)
          }}
        />
      )}
    </>
  )

  return (
    // Selama mengirim seluruh layar dikunci: item yang ditambah saat itu akan ikut terhapus.
    <main className={`page space-y-4 md:max-w-6xl lg:max-w-[90rem] ${wide ? '' : 'pb-28'}`} inert={busy}>
      {header}
      {cachedNote}
      {waiterBar}
      {tabs}

      {order ? (
        <div className="flex flex-col gap-2 rounded-md border border-brand bg-surface-300 px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <p>
            <span className="text-lg font-semibold">Meja {order.table_name}</span>
            <span className="small text-ink-muted"> · dibuka {formatTime(order.opened_at, timezone)}</span>
          </p>
          {/* HP: tombol di baris sendiri, dibagi rata, tulisan boleh dua baris (H10 ±360 px); tablet: satu baris dengan judul. */}
          <div className="flex gap-2 sm:shrink-0 [&>.btn]:min-w-0 [&>.btn]:flex-1 [&>.btn]:gap-1.5 [&>.btn]:px-2 [&>.btn]:text-center [&>.btn]:leading-tight [&>.btn]:whitespace-normal sm:[&>.btn]:flex-none sm:[&>.btn]:gap-2 sm:[&>.btn]:px-4 sm:[&>.btn]:whitespace-nowrap [&_svg]:shrink-0">
            {tableKitchen.length === 0 && drafts.length === 0 && (
              <button type="button" className="btn" onClick={closeEmptyTable}>
                Tutup Meja
              </button>
            )}
            <button type="button" className="btn" onClick={startRelocate}>
              <ArrowRightLeft className="size-4" />
              Pindah Meja
            </button>
            <button type="button" className="btn" onClick={() => leaveTable()}>
              <LayoutGrid className="size-4" />
              Daftar Meja
            </button>
          </div>
        </div>
      ) : (
      <div className="flex gap-2" role="radiogroup" aria-label="Jenis Pesanan">
        {data.types.map(t => (
          <button
            key={t.order_type}
            type="button"
            role="radio"
            aria-checked={orderType === t.order_type}
            className={`btn flex-1 ${orderType === t.order_type ? 'btn-primary' : ''}`}
            onClick={() => setOrderType(t.order_type)}
          >
            {orderTypeName[t.order_type]}
          </button>
        ))}
      </div>
      )}

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start lg:gap-4">
      <div className="min-w-0 space-y-4">
      {kind === 'online' && (
        <div className="card space-y-3">
          {data.channels.length === 0 ? (
            <p className="small text-error">Belum ada kanal online yang aktif di outlet ini.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {data.channels.map(c => (
                <button
                  key={c.id}
                  type="button"
                  className={`btn ${channelId === c.id ? 'btn-primary' : ''}`}
                  onClick={() => setChannelId(c.id)}
                  aria-pressed={channelId === c.id}
                >
                  {c.name}
                </button>
              ))}
            </div>
          )}
          <label className="block">
            Nomor Pesanan Kanal
            <input className="field font-mono" value={channelRef} onChange={e => setChannelRef(e.target.value)} maxLength={40} placeholder="Misalnya F-123" />
          </label>
        </div>
      )}

      {items.length > 0 && (
        <input
          type="search"
          className="field mt-0"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Cari menu…"
          aria-label="Cari Menu"
          autoComplete="off"
          enterKeyHint="search"
        />
      )}

      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {data.categories.map(c => (
          <button
            key={c.id}
            type="button"
            className={`btn shrink-0 ${!searching && category === c.id ? 'btn-primary' : ''}`}
            onClick={() => {
              setCategory(c.id)
              setQuery('')
            }}
            aria-pressed={!searching && category === c.id}
          >
            {c.name}
          </button>
        ))}
      </div>

      {items.length === 0 ? (
        <EmptyMenu hidden={data.hidden} />
      ) : shown.length === 0 ? (
        <p className="small text-ink-muted">Tidak ada menu yang cocok.</p>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {shown.map(item => {
              const qty = unsent.get(item.id) ?? 0
              return (
                <button
                  key={item.id}
                  type="button"
                  className="menu-tile relative flex min-h-20 flex-col items-start justify-between rounded-md border border-line bg-surface-200 p-3 text-left hover:bg-surface-300"
                  aria-label={qty > 0 ? `${item.name}, ${qty} di keranjang` : undefined}
                  onClick={() => tapItem(item)}
                >
                  <span className={`font-semibold leading-tight ${qty > 0 ? 'pr-8' : ''}`}>{item.name}</span>
                  <span className="small font-mono text-ink-muted">{formatRupiah(linePrice(item, { modifierIds: [] }, channel))}</span>
                  {qty > 0 && (
                    <span key={`qty-${qty}`} className="menu-badge" aria-hidden="true">
                      {qty}
                    </span>
                  )}
                  {added?.itemId === item.id && (
                    <span key={`added-${added.seq}`} className="menu-added" aria-hidden="true">
                      +{added.qty}
                    </span>
                  )}
                </button>
              )
            })}
        </div>
      )}

      </div>

      {wide && (
        <aside ref={fitToScreen} aria-label="Keranjang" className="card sticky top-4 flex max-h-[calc(100dvh-13rem)] min-h-80 flex-col p-0">
          {cartBody && count > 0 ? (
            <>
              <h2 className="heading border-b border-line px-4 py-3">{cartTitle}</h2>
              {/* Nama pelanggan di bawah daftar, supaya item pesanan terlihat lebih banyak. */}
              <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 [&>*]:shrink-0 [&>label]:order-1">{cartBody}</div>
              <div className="border-t border-line p-4">{cartFooter}</div>
            </>
          ) : (
            <div className="space-y-3 p-4">
              <h2 className="heading">{cartTitle}</h2>
              {notice && (
                <p role="status" className="small rounded-md border border-line bg-surface-200 px-3 py-2">
                  {notice}
                </p>
              )}
              <p className="small text-ink-muted">Belum ada item. Ketuk menu untuk menambah.</p>
            </div>
          )}
        </aside>
      )}
      </div>

      {!wide && count > 0 && totals && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface-100 p-3">
          <button type="button" className="btn btn-primary btn-lg mx-auto flex w-full max-w-md justify-between" onClick={() => setView('cart')}>
            <span className="flex items-center gap-2">
              <ShoppingBag className="size-5" />
              {order ? `Meja ${order.table_name} · ` : ''}
              <span key={count} className="count-bump">
                {count} Item
              </span>
              {order && drafts.length > 0 && <span className="tag">Belum Dikirim</span>}
            </span>
            <span className="font-mono">{formatRupiah(totals.total)}</span>
          </button>
        </div>
      )}

      {picking && (
        <Sheet
          title={picking.item.name}
          onClose={() => setPicking(null)}
          footer={
            <div className="space-y-2">
              {pickError && <p role="alert" className="small text-error">{pickError}</p>}
              <div className="flex items-center justify-between gap-3">
                <Qty value={picking.qty} onChange={qty => setPicking({ ...picking, qty })} />
                <button type="button" className="btn btn-primary btn-lg flex-1" onClick={addPicked}>
                  {picking.editKey ? 'Simpan' : 'Tambah'} {formatRupiah(linePrice(picking.item, { modifierIds: picking.selected }, channel) * picking.qty)}
                </button>
              </div>
            </div>
          }
        >
          {picking.item.groups.map(g => (
            <fieldset key={g.id}>
              <legend className="mb-2 font-semibold">
                {g.name}
                <span className="small ml-2 font-normal text-ink-muted">
                  {g.min_select > 0 ? 'Wajib' : 'Opsional'}
                  {g.max_select > 1 ? `, maks. ${g.max_select}` : ''}
                </span>
              </legend>
              <div className="grid grid-cols-2 gap-2">
                {g.modifiers.map(m => {
                  const on = picking.selected.includes(m.id)
                  return (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={on}
                      className={`btn h-auto min-h-12 flex-col items-start py-2 ${on ? 'btn-primary' : ''}`}
                      onClick={() => toggleModifier(g, m.id)}
                    >
                      <span>{m.name}</span>
                      {m.extra_price > 0 && <span className="small font-mono">+{formatRupiah(m.extra_price)}</span>}
                    </button>
                  )
                })}
              </div>
            </fieldset>
          ))}
          <label className="block">
            Catatan
            <input
              className="field"
              value={picking.note}
              onChange={e => setPicking({ ...picking, note: e.target.value })}
              maxLength={140}
              placeholder="Misalnya es sedikit"
            />
          </label>
        </Sheet>
      )}

      {!wide && view === 'cart' && totals && !adjusting && !picking && (
        <Sheet title={cartTitle} onClose={() => setView('menu')} locked={busy} footer={cartFooter}>
          {cartBody}
        </Sheet>
      )}

      {(view === 'cart' || wide) && totals && adjusting && (() => {
        if (adjusting === 'order') {
          return (
            <AdjustSheet
              device={device}
              title="Seluruh Pesanan"
              base={totals.orderBase}
              current={orderDiscount ? { discount: orderDiscount } : null}
              allowCompliment
              complimentHint="Semua item di pesanan ini jadi compliment; diskon yang sudah ada dilepas."
              types={data.complimentTypes}
              freeBps={freeBps}
              can={can}
              onApply={applyOrder}
              onClose={() => setAdjusting(null)}
            />
          )
        }
        const l = cart.find(x => x.key === adjusting.line)
        if (!l) return null
        const item = data.items.get(l.itemId)
        return (
          <AdjustSheet
            device={device}
            title={`${lineName(item, l)} ×${l.qty}`}
            base={totals.lines[l.key]?.value ?? 0}
            current={l.discount ? { discount: l.discount } : l.compliment ? { compliment: l.compliment } : null}
            allowCompliment
            types={data.complimentTypes}
            freeBps={freeBps}
            can={can}
            onApply={a => applyLine(l.key, a)}
            onClose={() => setAdjusting(null)}
          />
        )
      })()}

      {view === 'pay' && totals && settlement && (
        <Sheet
          title={totals.total === 0 ? 'Tanpa Bayar' : `Bayar ${formatRupiah(totals.total)}`}
          onClose={() => setView('cart')}
          locked={busy}
          footer={
            <div className="space-y-2">
              {message && <p role="alert" className="small text-error">{message}</p>}
              <button type="button" className="btn btn-primary btn-block btn-lg" onClick={() => void submit()} disabled={busy}>
                {busy ? 'Menyimpan…' : 'Selesaikan'}
              </button>
            </div>
          }
        >
          {(kind === 'dine_in' || identityMode !== 'off') && (
            <div className="space-y-3 border-b border-line pb-4">
              {kind === 'dine_in' && (
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold">Jumlah Tamu</span>
                  <Qty value={pax} onChange={changePax} />
                </div>
              )}
              {identityMode !== 'off' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    Nama PIC <span className="font-normal text-ink-muted">(opsional)</span>
                    <input className="field" value={picName} onChange={e => setPicName(e.target.value)} maxLength={60} autoComplete="off" />
                  </label>
                  <label className="block">
                    No. HP {identityMode === 'optional' && <span className="font-normal text-ink-muted">(opsional)</span>}
                    <input
                      className="field font-mono"
                      inputMode="tel"
                      value={phone}
                      onChange={e => setPhone(e.target.value)}
                      maxLength={20}
                      placeholder="0812 3456 7890"
                      autoComplete="off"
                    />
                    <span className="hint">Ketik 0 bila pelanggan tidak mau memberi nomor.</span>
                  </label>
                </div>
              )}
            </div>
          )}
          {kind === 'online' ? (
            <p>
              Dibayar lewat <span className="font-semibold">{channel?.name ?? 'kanal'}</span>. Tidak masuk kas laci.
            </p>
          ) : totals.total === 0 ? (
            <p>Total Rp0 karena seluruhnya compliment atau diskon. Tidak ada pembayaran yang dicatat.</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                {data.methods
                  .filter(m => m.kind !== 'cash')
                  .map(m => (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={m.id in nonCash}
                      className={`btn ${m.id in nonCash ? 'btn-primary' : ''}`}
                      onClick={() => toggleMethod(m)}
                    >
                      {m.name}
                    </button>
                  ))}
              </div>
              {Object.keys(nonCash).map(id => {
                const m = data.methods.find(x => x.id === id)
                return (
                  <label key={id} className="block">
                    {m?.name}
                    <div className="relative mt-1">
                      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-ink-muted">Rp</span>
                      <input
                        className="field mt-0 pl-10 font-mono text-lg"
                        inputMode="numeric"
                        value={nonCash[id]}
                        onChange={e => setNonCash({ ...nonCash, [id]: e.target.value })}
                      />
                    </div>
                  </label>
                )
              })}
              {settlement.remainder > 0 && cashOn && (
                <div className="space-y-2">
                  <label className="block">
                    Tunai Diterima
                    <span className="small ml-2 text-ink-muted">
                      harus {formatRupiah(settlement.cashDue)}
                      {settlement.rounding !== 0 && ` (dibulatkan dari ${formatRupiah(settlement.remainder)})`}
                    </span>
                    <div className="relative mt-1">
                      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-ink-muted">Rp</span>
                      <input
                        className="field mt-0 h-14 pl-10 font-mono text-2xl"
                        inputMode="numeric"
                        value={tendered}
                        onChange={e => setTendered(e.target.value)}
                        placeholder={formatAmount(settlement.cashDue)}
                      />
                    </div>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {quickCash(settlement.cashDue).map(v => (
                      <button key={v} type="button" className="btn font-mono" onClick={() => setTendered(formatAmount(v))}>
                        {v === settlement.cashDue ? 'Uang Pas' : formatRupiah(v)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <dl className="space-y-1 border-t border-line pt-3">
                {settlement.overpaid ? (
                  <p className="small text-error">Non-tunai melebihi total.</p>
                ) : settlement.remainder === 0 ? (
                  <p className="small text-ink-muted">Lunas tanpa tunai.</p>
                ) : !cashOn ? (
                  <div className="space-y-1">
                    <div className="flex justify-between text-lg font-semibold">
                      <dt>Kurang</dt>
                      <dd className="font-mono text-error">{formatRupiah(settlement.remainder)}</dd>
                    </div>
                    <p className="small text-ink-muted">Tunai tidak aktif di outlet ini. Pilih metode non-tunai.</p>
                  </div>
                ) : (
                  <div className="flex justify-between text-lg font-semibold">
                    <dt>{settlement.short > 0 ? 'Kurang' : 'Kembalian'}</dt>
                    <dd className={`font-mono ${settlement.short > 0 ? 'text-error' : ''}`}>
                      {formatRupiah(settlement.short > 0 ? settlement.short : settlement.change)}
                    </dd>
                  </div>
                )}
              </dl>
            </>
          )}
        </Sheet>
      )}
    </main>
  )
}
