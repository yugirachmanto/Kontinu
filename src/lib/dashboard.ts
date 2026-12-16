/** Ringkasan back office: periode, perbandingan, dan bentuk data dari sales_dashboard. */

export interface DashboardTotals {
  /** Nilai menu sebelum diskon dan void (harga menu, tanpa compliment). */
  item_sales: number
  /** Nilai menu yang di-void (harga menu). */
  void_value: number
  receipts: number
  gross: number
  discount: number
  net: number
  service: number
  tax: number
  total: number
  compliment: number
  voids: number
  refund: number
  /** Tahap S1; kosong bila database belum diperbarui. MDR perkiraan dari uang diterima. */
  mdr?: number
  /** Pax dari struk yang pax-nya tercatat (bawa pulang dan online selalu 1). */
  pax?: number
  pax_transactions?: number
  /** Sales Collect dari struk yang pax-nya tercatat saja: pembagi Rata-rata per Pax. */
  pax_sales_collect?: number
}

export interface DashboardBreakdown {
  by_method: { name: string; kind: string; amount: number }[]
  by_category: { name: string; qty: number; value: number }[]
  by_order_type: { order_type: string; receipts: number; net: number }[]
  by_channel: { name: string; logo: string | null; receipts: number; net: number }[]
  /** Pesanan Online aktif dan ada kanal terpasang di salah satu outlet. */
  channels_active: boolean
  top_menu: { name: string; qty: number; value: number }[]
  /** Paling sedikit terjual, di luar lima teratas. */
  bottom_menu: { name: string; qty: number; value: number }[]
  unsold_count: number
  /** Paling banyak sepuluh nama, urut abjad. */
  unsold: string[]
}

export interface DashboardData {
  from: string
  to: string
  outlets: number
  current: DashboardTotals
  previous: DashboardTotals
  /** Untuk Hari Ini yang masih berjalan: pembanding hanya sampai saat ini kemarin. */
  previous_until?: string | null
  /** Struk pada hari bisnis yang belum di-Settlement. */
  unsettled?: { days: number; receipts: number }
  breakdown: DashboardBreakdown
  /** revenue: net dikurangi MDR perkiraan (Tahap S1); kosong bila database belum diperbarui. */
  by_day: { date: string; net: number; revenue?: number; receipts: number }[]
  by_hour: { hour: number; net: number; revenue?: number; receipts: number }[]
}

export const periods = ['hari-ini', 'kemarin', '7-hari', '30-hari', 'bulan-ini', 'bulan-lalu'] as const
export type Period = (typeof periods)[number] | 'rentang'

export const periodName: Record<Period, string> = {
  'hari-ini': 'Hari Ini',
  kemarin: 'Kemarin',
  '7-hari': '7 Hari',
  '30-hari': '30 Hari',
  'bulan-ini': 'Bulan Ini',
  'bulan-lalu': 'Bulan Lalu',
  rentang: 'Rentang',
}

const isDate = (v: string | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))

/** Tanggal (YYYY-MM-DD) hari ini di zona waktu outlet. */
export function todayIn(timezone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export const dayCount = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1

/**
 * Rentang dari pilihan di URL. Rentang bebas yang tidak sah, terbalik, atau lebih dari satu tahun
 * kembali ke periode bawaan halaman (Hari Ini, atau fallback).
 */
export function resolvePeriod(
  wanted: string | undefined,
  today: string,
  from?: string,
  to?: string,
  fallback: Exclude<Period, 'rentang'> = 'hari-ini',
): { period: Period; from: string; to: string } {
  if (wanted === 'rentang' && isDate(from) && isDate(to) && from <= to && to <= today && dayCount(from, to) <= 366) {
    return { period: 'rentang', from, to }
  }
  // Periode tidak dikenal atau rentang tidak sah: periode bawaan halaman.
  const period = (periods as readonly string[]).includes(wanted ?? '') ? (wanted as Exclude<Period, 'rentang'>) : fallback
  switch (period) {
    case 'kemarin':
      return {
        period: 'kemarin',
        from: addDays(today, -1),
        to: addDays(today, -1),
      }
    case '7-hari':
      return { period: '7-hari', from: addDays(today, -6), to: today }
    case '30-hari':
      return { period: '30-hari', from: addDays(today, -29), to: today }
    case 'bulan-ini':
      return { period: 'bulan-ini', from: `${today.slice(0, 8)}01`, to: today }
    case 'bulan-lalu': {
      // Hari terakhir bulan lalu = sehari sebelum tanggal 1 bulan ini.
      const to = addDays(`${today.slice(0, 8)}01`, -1)
      return { period: 'bulan-lalu', from: `${to.slice(0, 8)}01`, to }
    }
    default:
      return { period: 'hari-ini', from: today, to: today }
  }
}

/** Perubahan dibanding periode sebelumnya, dalam persen; null bila periode sebelumnya nol. */
export function change(current: number, previous: number): number | null {
  if (previous === 0) return null
  return ((current - previous) / Math.abs(previous)) * 100
}

export const average = (net: number, receipts: number) => (receipts > 0 ? Math.round(net / receipts) : 0)

/**
 * Angka Outlet Sales sesuai definisi blueprint (docs/keputusan-alur.md):
 * Gross Sales = Item Sales + pajak/service di luar harga; Sales Collect = Gross Sales − diskon − void − MDR;
 * Revenue = Sales Collect − pajak − service. Rata-rata dari Sales Collect, sama dengan Laporan Sales Collect.
 * Rata-rata per Pax dan TPP hanya dari transaksi yang pax-nya tercatat.
 */
export function outletSales(t: DashboardTotals) {
  const added = t.total - (t.gross - t.discount)
  const grossSales = t.item_sales + added
  const mdr = t.mdr ?? 0
  const salesCollect = grossSales - t.discount - t.void_value - mdr
  const revenue = salesCollect - t.tax - t.service
  const pax = t.pax ?? 0
  const paxTransactions = t.pax_transactions ?? 0
  return {
    grossSales,
    mdr,
    salesCollect,
    revenue,
    perTransaction: average(salesCollect, t.receipts),
    /** Kosong bila belum ada pax tercatat. */
    perPax: pax > 0 && t.pax_sales_collect !== undefined ? Math.round(t.pax_sales_collect / pax) : null,
    /** TPP = Transaksi ÷ Pax (definisi pemilik, 16 Desember), dua desimal. */
    tpp: pax > 0 ? Math.round((paxTransactions / pax) * 100) / 100 : null,
  }
}

const shortDate = new Intl.DateTimeFormat('id-ID', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
})
export const formatShortDate = (date: string) => shortDate.format(new Date(`${date}T00:00:00Z`))
export const formatHour = (hour: number) => `${String(hour).padStart(2, '0')}.00`
