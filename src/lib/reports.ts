/** Laporan back office: jenis, data dari database, dan tabel yang sama untuk layar dan berkas Excel. */
import { average, type DashboardTotals } from './dashboard'
import { sortMethods, type PaymentKind } from './payment-methods'
import { averagePerPax, type SalesCollect } from './settlement'
import { formatBusinessDate } from './shifts'

export const reportKinds = {
  harian: { db: 'harian', title: 'Penjualan Harian', note: 'Satu baris per tanggal bisnis. Rumus sama dengan Rincian Penjualan di Ringkasan.' },
  menu: { db: 'menu', title: 'Penjualan per Menu', note: 'Porsi terjual sesudah void. Compliment dihitung terpisah dan bernilai nol.' },
  'metode-bayar': {
    db: 'metode',
    title: 'Pembayaran per Metode',
    note: 'Uang diterima per tanggal bisnis, dikurangi refund. Cocokkan dengan mutasi bank, QRIS, atau EDC.',
  },
  'diskon-void': {
    db: 'staf',
    title: 'Diskon & Void per Orang',
    note: 'Siapa memberi diskon, compliment, dan void, serta siapa menyetujuinya dengan PIN. Nilai diskon dan compliment saat diberikan.',
    empty: 'Tidak ada diskon, compliment, atau void pada periode ini.',
  },
  'selisih-kas': {
    db: 'kas',
    title: 'Selisih Kas per Shift',
    note: 'Selisih = kas dihitung saat tutup shift − kas seharusnya. Minus berarti kas kurang.',
    empty: 'Belum ada shift pada periode ini.',
  },
  'pajak-service': {
    db: 'pajak',
    title: 'Pajak & Service per Bulan',
    note: 'Per bulan dan outlet, sesudah void. Angkanya sama dengan Ringkasan; pakai sebagai bahan laporan PB1.',
  },
  'per-outlet': {
    db: 'outlet',
    title: 'Perbandingan Outlet',
    note: 'Satu baris per outlet. Pilih Semua Outlet di header untuk membandingkan seluruh outlet.',
  },
  'sales-collect': {
    db: 'collect',
    title: 'Sales Collect',
    note: 'Gross Sales − diskon − void − MDR perkiraan = Sales Collect; dikurangi pajak dan service = Revenue. Sementara sampai MDR sebenarnya dicatat di Accounting.',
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
  people?: {
    name: string
    discounts: number
    discount_amount: number
    compliments: number
    compliment_amount: number
    voids: number
    void_amount: number
    refund: number
  }[]
  approvers?: { name: string; discounts: number; compliments: number; voids: number }[]
  shifts?: {
    date: string
    outlet: string
    device: string
    number: number
    opened_by: string | null
    closed_by: string | null
    opening_cash: number
    expected_cash: number | null
    counted_cash: number | null
    difference: number | null
    offline: boolean
  }[]
  /** dpp: Dasar Pengenaan Pajak (Revenue sebelum MDR + Service bila kena pajak, hanya struk berpajak); kosong di data lama. */
  months?: { month: string; outlet: string; receipts: number; net: number; service: number; dpp?: number; tax: number; total: number }[]
  by_outlet?: (DashboardTotals & { code: string; name: string })[]
  collect?: (SalesCollect & { date: string; outlet: string; status: 'belum' | 'sementara' | 'final' })[]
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
/** Revenue = Sales Collect − pajak − service = net struk dikurangi MDR perkiraan (Tahap S1). Data lama tanpa MDR: sama dengan net. */
const revenue = (t: DashboardTotals) => t.net - (t.mdr ?? 0)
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
    ['MDR Perkiraan', true, d => d.mdr ?? 0],
    ['Revenue', true, revenue],
    ['Compliment', true, d => d.compliment],
    ['Refund', true, d => d.refund],
  ]
  const receipts = sum(days, d => d.receipts)
  const net = sum(days, revenue)
  return {
    header: ['Tanggal', ...columns.map(c => c[0]), 'Rata-rata per Struk'],
    numeric: [false, ...columns.map(() => true), true],
    money: [false, ...columns.map(c => c[1]), true],
    rows: days.map(d => [date(d.date), ...columns.map(c => c[2](d)), average(revenue(d), d.receipts)]),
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

export function staffTables(data: ReportData): Table[] {
  const people = data.people ?? []
  const columns: [string, boolean, (p: NonNullable<ReportData['people']>[number]) => number][] = [
    ['Diskon', false, p => p.discounts],
    ['Nilai Diskon', true, p => p.discount_amount],
    ['Compliment', false, p => p.compliments],
    ['Nilai Compliment', true, p => p.compliment_amount],
    ['Void', false, p => p.voids],
    ['Nilai Void', true, p => p.void_amount],
    ['Refund', true, p => p.refund],
  ]
  const tables: Table[] = [
    {
      title: 'Diberikan oleh',
      header: ['Nama', ...columns.map(c => c[0])],
      numeric: [false, ...columns.map(() => true)],
      money: [false, ...columns.map(c => c[1])],
      rows: people.map(p => [p.name, ...columns.map(c => c[2](p))]),
      total: people.length ? ['Total', ...columns.map(c => sum(people, c[2]))] : undefined,
    },
  ]
  const approvers = data.approvers ?? []
  if (approvers.length)
    tables.push({
      title: 'Disetujui dengan PIN',
      header: ['Nama', 'Diskon', 'Compliment', 'Void'],
      numeric: [false, true, true, true],
      money: [false, false, false, false],
      rows: approvers.map(a => [a.name, a.discounts, a.compliments, a.voids]),
    })
  return tables
}

export function cashTable(data: ReportData): Table {
  const shifts = data.shifts ?? []
  const manyOutlets = data.outlets > 1
  return {
    header: [
      'Tanggal',
      ...(manyOutlets ? ['Outlet'] : []),
      'Perangkat',
      'Shift',
      'Dibuka oleh',
      'Ditutup oleh',
      'Kas Awal',
      'Kas Seharusnya',
      'Kas Dihitung',
      'Selisih',
    ],
    numeric: [false, ...(manyOutlets ? [false] : []), false, true, false, false, true, true, true, true],
    money: [false, ...(manyOutlets ? [false] : []), false, false, false, false, true, true, true, true],
    rows: shifts.map(s => [
      date(s.date),
      ...(manyOutlets ? [s.outlet] : []),
      s.device,
      s.number,
      s.opened_by ?? '',
      s.closed_by ?? '',
      s.opening_cash,
      s.expected_cash,
      s.counted_cash,
      s.difference,
    ]),
    flags: shifts.map(s => (s.expected_cash === null ? 'Belum Ditutup' : s.offline ? 'Offline' : null)),
    total: shifts.length
      ? ['Total', ...(manyOutlets ? [''] : []), '', null, '', '', null, null, null, sum(shifts, s => s.difference ?? 0)]
      : undefined,
  }
}

const monthName = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' })

export function taxTable(data: ReportData): Table {
  const months = data.months ?? []
  const manyOutlets = new Set(months.map(m => m.outlet)).size > 1 || data.outlets > 1
  const columns: [string, boolean, (m: NonNullable<ReportData['months']>[number]) => number][] = [
    ['Struk', false, m => m.receipts],
    // Dasar DPP: sesudah diskon dan void, tanpa service dan pajak, sebelum MDR.
    ['Revenue Sebelum MDR', true, m => m.net],
    ['Service', true, m => m.service],
    ['DPP Pajak', true, m => m.dpp ?? 0],
    ['Pajak', true, m => m.tax],
    ['Revenue Gross', true, m => m.total],
  ]
  return {
    header: ['Bulan', ...(manyOutlets ? ['Outlet'] : []), ...columns.map(c => c[0])],
    numeric: [false, ...(manyOutlets ? [false] : []), ...columns.map(() => true)],
    money: [false, ...(manyOutlets ? [false] : []), ...columns.map(c => c[1])],
    rows: months.map(m => [monthName.format(new Date(`${m.month}-01T00:00:00Z`)), ...(manyOutlets ? [m.outlet] : []), ...columns.map(c => c[2](m))]),
    total: months.length ? ['Total', ...(manyOutlets ? [''] : []), ...columns.map(c => sum(months, c[2]))] : undefined,
  }
}

export function outletTable(data: ReportData): Table {
  const outlets = data.by_outlet ?? []
  const net = sum(outlets, revenue)
  const receipts = sum(outlets, o => o.receipts)
  const columns: [string, boolean, (o: DashboardTotals) => number][] = [
    ['Struk', false, o => o.receipts],
    ['Item Sales', true, o => o.item_sales],
    ['Diskon', true, o => o.discount],
    ['Void', true, o => o.void_value],
    ['MDR Perkiraan', true, o => o.mdr ?? 0],
    ['Revenue', true, revenue],
    ['Compliment', true, o => o.compliment],
    ['Refund', true, o => o.refund],
  ]
  return {
    header: ['Outlet', ...columns.map(c => c[0]), 'Rata-rata per Struk', 'Kontribusi (%)'],
    numeric: [false, ...columns.map(() => true), true, true],
    money: [false, ...columns.map(c => c[1]), true, false],
    rows: outlets.map(o => [`${o.code} ${o.name}`, ...columns.map(c => c[2](o)), average(revenue(o), o.receipts), pct(revenue(o), net)]),
    total: outlets.length > 1 ? ['Total', ...columns.map(c => sum(outlets, c[2])), average(net, receipts), net > 0 ? 100 : 0] : undefined,
  }
}

const collectStatus = { belum: 'Belum Settlement', sementara: 'Sementara', final: null } as const

/** Sales Collect per tanggal operasional (dan outlet bila lebih dari satu). Rata-rata dari Sales Collect. */
export function collectTable(data: ReportData): Table {
  const rows = data.collect ?? []
  const manyOutlets = new Set(rows.map(r => r.outlet)).size > 1 || data.outlets > 1
  const columns: [string, boolean, (r: SalesCollect) => number][] = [
    ['Gross Sales', true, r => r.gross_sales],
    ['Diskon', true, r => r.discounts],
    ['Void', true, r => r.voids],
    ['MDR Perkiraan', true, r => r.mdr_estimate],
    ['Sales Collect', true, r => r.sales_collect],
    ['Pajak', true, r => r.tax],
    ['Service', true, r => r.service],
    ['Revenue', true, r => r.revenue],
    ['Transaksi', false, r => r.transactions],
    ['Pax', false, r => r.pax],
  ]
  // Rata-rata per Pax hanya dari transaksi yang pax-nya tercatat; tanpa pax ditulis "—", bukan Rp0.
  const perPax = (r: Parameters<typeof averagePerPax>[0]): Cell => averagePerPax(r) ?? '—'
  const averages = (r: SalesCollect) => [average(r.sales_collect, r.transactions), perPax(r)]
  const totals = Object.fromEntries(columns.map(([name, , pick]) => [name, sum(rows, pick)]))
  const totalPax = {
    sales_collect: totals['Sales Collect']!,
    transactions: totals['Transaksi']!,
    pax: totals['Pax']!,
    pax_transactions: sum(rows, r => r.pax_transactions),
    pax_sales_collect: rows.every(r => r.pax_sales_collect !== undefined) ? sum(rows, r => r.pax_sales_collect ?? 0) : undefined,
  }
  return {
    header: ['Tanggal', ...(manyOutlets ? ['Outlet'] : []), ...columns.map(c => c[0]), 'Rata-rata per Transaksi', 'Rata-rata per Pax'],
    numeric: [false, ...(manyOutlets ? [false] : []), ...columns.map(() => true), true, true],
    money: [false, ...(manyOutlets ? [false] : []), ...columns.map(c => c[1]), true, true],
    rows: rows.map(r => [date(r.date), ...(manyOutlets ? [r.outlet] : []), ...columns.map(c => c[2](r)), ...averages(r)]),
    flags: rows.map(r => collectStatus[r.status]),
    total: rows.length
      ? [
          'Total',
          ...(manyOutlets ? [''] : []),
          ...columns.map(c => totals[c[0]]!),
          average(totals['Sales Collect']!, totals['Transaksi']!),
          perPax(totalPax),
        ]
      : undefined,
  }
}

export function reportTables(slug: ReportSlug, data: ReportData): Table[] {
  switch (slug) {
    case 'harian':
      return [dailyTable(data.days ?? [])]
    case 'menu':
      return menuTables(data)
    case 'metode-bayar':
      return [methodTable(data.methods ?? [])]
    case 'diskon-void':
      return staffTables(data)
    case 'selisih-kas':
      return [cashTable(data)]
    case 'pajak-service':
      return [taxTable(data)]
    case 'per-outlet':
      return [outletTable(data)]
    case 'sales-collect':
      return [collectTable(data)]
  }
}
