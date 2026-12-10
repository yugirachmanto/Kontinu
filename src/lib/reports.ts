/** Laporan back office: jenis, data dari database, dan tabel yang sama untuk layar dan berkas Excel. */
import { average, type DashboardTotals } from './dashboard'
import { sortMethods, type PaymentKind } from './payment-methods'
import { formatBusinessDate } from './shifts'

export const reportKinds = {
  harian: { db: 'harian', title: 'Penjualan Harian', note: 'Satu baris per tanggal bisnis. Rumus sama dengan Rincian Penjualan di Ringkasan.' },
  menu: { db: 'menu', title: 'Penjualan per Menu', note: 'Porsi terjual sesudah void. Compliment dihitung terpisah dan bernilai nol.' },
  'metode-bayar': {
    db: 'metode',
    title: 'Pembayaran per Metode',
    note: 'Uang diterima per tanggal bisnis, dikurangi refund. Cocokkan dengan mutasi bank, QRIS, atau EDC.',
  },
} as const
export type ReportSlug = keyof typeof reportKinds
export const isReportSlug = (value: string): value is ReportSlug => value in reportKinds

interface Common {
  from: string
  to: string
  outlets: number
  unsettled: { days: number; receipts: number }
}
export type DailyRow = DashboardTotals & { date: string; settled: boolean }
export type ReportData = Common & {
  days?: DailyRow[]
  menu?: { category: string; name: string; qty: number; compliment_qty: number; value: number }[]
  modifiers?: { group: string; name: string; qty: number; value: number }[]
  methods?: { date: string; name: string; kind: PaymentKind; amount: number }[]
}

export type Cell = string | number | null
export interface Table {
  title?: string
  header: string[]
  /** Kolom angka (rata kanan, format Rupiah atau jumlah). */
  numeric: boolean[]
  /** Kolom uang; sisanya jumlah biasa. */
  money: boolean[]
  rows: Cell[][]
  /** Tanda per baris, misalnya "belum Settlement". */
  flags?: (string | null)[]
  total?: Cell[]
}

const sum = <T>(list: T[], pick: (item: T) => number) => list.reduce((s, item) => s + pick(item), 0)
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0)
/** Service dan pajak yang ditambahkan saat bayar (harga menu belum termasuk). */
const added = (t: DashboardTotals) => t.total - (t.gross - t.discount)
const date = (d: string) => formatBusinessDate(d.slice(0, 10))

export function dailyTable(days: DailyRow[]): Table {
  const withAdded = days.some(d => added(d) !== 0)
  const columns: [string, boolean, (d: DashboardTotals) => number][] = [
    ['Struk', false, d => d.receipts],
    ['Item Sales', true, d => d.item_sales],
    ['Diskon', true, d => d.discount],
    ['Void', true, d => d.void_value],
    ...(withAdded ? [['Service & Pajak di Luar Harga', true, added] as [string, boolean, (d: DashboardTotals) => number]] : []),
    ['Revenue Gross', true, d => d.total],
    ['Service', true, d => d.service],
    ['Pajak', true, d => d.tax],
    ['Revenue Net', true, d => d.net],
    ['Compliment', true, d => d.compliment],
    ['Refund', true, d => d.refund],
  ]
  const receipts = sum(days, d => d.receipts)
  const net = sum(days, d => d.net)
  return {
    header: ['Tanggal', ...columns.map(c => c[0]), 'Rata-rata per Struk'],
    numeric: [false, ...columns.map(() => true), true],
    money: [false, ...columns.map(c => c[1]), true],
    rows: days.map(d => [date(d.date), ...columns.map(c => c[2](d)), average(d.net, d.receipts)]),
    flags: days.map(d => (d.settled ? null : 'Belum Settlement')),
    total: days.length ? ['Total', ...columns.map(c => sum(days, c[2])), average(net, receipts)] : undefined,
  }
}

export function menuTables(data: ReportData): Table[] {
  const menu = data.menu ?? []
  const value = sum(menu, m => m.value)
  const tables: Table[] = [
    {
      title: 'Menu',
      header: ['Kategori', 'Menu', 'Porsi', 'Compliment', 'Nilai', 'Kontribusi (%)'],
      numeric: [false, false, true, true, true, true],
      money: [false, false, false, false, true, false],
      rows: menu.map(m => [m.category, m.name, m.qty, m.compliment_qty, m.value, pct(m.value, value)]),
      total: menu.length ? ['Total', '', sum(menu, m => m.qty), sum(menu, m => m.compliment_qty), value, menu.length ? 100 : 0] : undefined,
    },
  ]
  // Per kategori, dari baris menu yang sama.
  const categories = [...new Set(menu.map(m => m.category))]
    .map(name => {
      const items = menu.filter(m => m.category === name)
      return { name, qty: sum(items, m => m.qty), value: sum(items, m => m.value) }
    })
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name, 'id'))
  if (categories.length)
    tables.push({
      title: 'Kategori',
      header: ['Kategori', 'Porsi', 'Nilai', 'Kontribusi (%)'],
      numeric: [false, true, true, true],
      money: [false, false, true, false],
      rows: categories.map(c => [c.name, c.qty, c.value, pct(c.value, value)]),
    })
  const modifiers = data.modifiers ?? []
  if (modifiers.length)
    tables.push({
      title: 'Pilihan Tambahan',
      header: ['Grup', 'Pilihan', 'Dipilih', 'Tambahan Harga'],
      numeric: [false, false, true, true],
      money: [false, false, false, true],
      rows: modifiers.map(m => [m.group, m.name, m.qty, m.value]),
      total: ['Total', '', sum(modifiers, m => m.qty), sum(modifiers, m => m.value)],
    })
  return tables
}

export function methodTable(rows: NonNullable<ReportData['methods']>): Table {
  const methods = sortMethods([...new Map(rows.map(r => [r.name, { name: r.name, kind: r.kind }])).values()])
  const dates = [...new Set(rows.map(r => r.date.slice(0, 10)))].sort()
  const amount = (d: string, name: string) =>
    sum(
      rows.filter(r => r.date.slice(0, 10) === d && r.name === name),
      r => r.amount,
    )
  return {
    header: ['Tanggal', ...methods.map(m => m.name), 'Total'],
    numeric: [false, ...methods.map(() => true), true],
    money: [false, ...methods.map(() => true), true],
    rows: dates.map(d => [date(d), ...methods.map(m => amount(d, m.name)), sum(methods, m => amount(d, m.name))]),
    total: dates.length
      ? [
          'Total',
          ...methods.map(m =>
            sum(
              rows.filter(r => r.name === m.name),
              r => r.amount,
            ),
          ),
          sum(rows, r => r.amount),
        ]
      : undefined,
  }
}

export function reportTables(slug: ReportSlug, data: ReportData): Table[] {
  if (slug === 'harian') return [dailyTable(data.days ?? [])]
  if (slug === 'menu') return menuTables(data)
  return [methodTable(data.methods ?? [])]
}
