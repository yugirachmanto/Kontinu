/**
 * Antrean kasir offline. Buka shift, penjualan, void, dan tutup shift dicatat di tablet sebagai
 * entri, lalu dikirim berurutan ke server. Entri yang ditolak server tidak pernah dihapus:
 * ditandai gagal (Perlu Tindakan) dan bisa dikirim ulang. Fungsi di sini murni; penyimpanannya
 * di offline-db.ts.
 */
import type { Receipt } from './receipt'
import type { KitchenMeta, TableChangeMeta } from './table-order'
import type { VoidMeta } from './void'

/** kitchen: Kirim ke Dapur untuk pesanan meja; table: pindah atau gabung meja. */
export type EntryKind = 'open_shift' | 'sale' | 'void' | 'close_shift' | 'kitchen' | 'table'
export type EntryStatus = 'pending' | 'sent' | 'failed'

/** Ringkasan penjualan untuk layar kasir dan hitung kas, sebelum server menjawab. */
export interface SaleMeta {
  bill_number: string
  business_date: string
  seq: number
  queue_number: number | null
  total: number
  /** Tunai yang masuk laci (setelah pembulatan, tanpa kembalian). */
  cash: number
  change: number
  cash_rounding: number
  label: string
  payment: string
  ordered_at: string
  /** Nama item per baris, untuk void dari antrean. Salinan lama: tidak ada. */
  item_names?: string[]
  /** Diskon dan nilai compliment, untuk rekap shift. Salinan lama: tidak ada. */
  discount?: number
  compliment?: number
  /** Isi struk untuk Cetak Ulang, tanpa kepala struk. Salinan lama: tidak ada. */
  receipt?: Omit<Receipt, 'billNumber' | 'pending'>
}

export interface ShiftMeta {
  business_date: string
  opening_cash: number
  opened_at: string
}

export interface Entry {
  key?: number
  kind: EntryKind
  shift_id: string
  payload: Record<string, unknown>
  meta?: SaleMeta | ShiftMeta | VoidMeta | KitchenMeta | TableChangeMeta
  created_at: string
  status: EntryStatus
  attempts: number
  error?: string
  result?: Record<string, unknown>
}

export interface LocalShift {
  id: string
  /** Nomor dari server; kosong selama buka shift belum terkirim. */
  number: number | null
  business_date: string
  opened_at: string
  opening_cash: number
  synced: boolean
  conflict: boolean
}

/** Shift yang sedang terbuka di tablet ini: buka shift terakhir (yang tidak ditolak) tanpa tutup shift. */
export function currentShift(entries: readonly Entry[]): LocalShift | null {
  const closed = new Set(entries.filter(e => e.kind === 'close_shift').map(e => e.shift_id))
  const open = [...entries].reverse().find(e => e.kind === 'open_shift' && e.status !== 'failed' && !closed.has(e.shift_id))
  if (!open) return null
  const meta = open.meta as ShiftMeta
  const result = open.result
  return {
    id: open.shift_id,
    number: typeof result?.number === 'number' ? result.number : null,
    business_date: typeof result?.business_date === 'string' ? result.business_date : meta.business_date,
    opened_at: typeof result?.opened_at === 'string' ? result.opened_at : meta.opened_at,
    opening_cash: meta.opening_cash,
    synced: open.status === 'sent',
    conflict: result?.conflict === true,
  }
}

/** Penjualan di satu shift yang belum ditolak (terkirim atau menunggu). */
export const shiftSales = (entries: readonly Entry[], shiftId: string) =>
  entries.filter(e => e.kind === 'sale' && e.shift_id === shiftId && e.status !== 'failed')

/**
 * Kas seharusnya menurut tablet: modal awal + tunai dari penjualan shift ini - tunai yang
 * dikembalikan karena void. Server menghitung ulang saat terkirim.
 */
export function localExpectedCash(entries: readonly Entry[], shift: Pick<LocalShift, 'id' | 'opening_cash'>) {
  const sales = shiftSales(entries, shift.id).reduce((sum, e) => sum + (e.meta as SaleMeta).cash, shift.opening_cash)
  const refunds = entries
    .filter(e => e.kind === 'void' && e.shift_id === shift.id && e.status !== 'failed')
    .reduce((sum, e) => sum + ((e.meta as VoidMeta | undefined)?.cash ?? 0), 0)
  return sales - refunds
}

/** Nomor urut struk berikutnya untuk hari bisnis ini: yang terbesar dari tablet dan server. Nomor yang gagal tetap terpakai. */
export function nextSeq(entries: readonly Entry[], businessDate: string, serverNext = 1) {
  const used = entries
    .filter(e => e.kind === 'sale' && (e.meta as SaleMeta).business_date === businessDate)
    .map(e => (e.meta as SaleMeta).seq)
  return Math.max(serverNext, ...used.map(n => n + 1), 1)
}

export function nextQueue(entries: readonly Entry[], businessDate: string, serverNext = 1) {
  const used = entries
    .filter(e => e.kind === 'sale' && (e.meta as SaleMeta).business_date === businessDate)
    .flatMap(e => ((e.meta as SaleMeta).queue_number ? [(e.meta as SaleMeta).queue_number!] : []))
  return Math.max(serverNext, ...used.map(n => n + 1), 1)
}

export const pendingEntries = (entries: readonly Entry[]) => entries.filter(e => e.status === 'pending')
export const failedEntries = (entries: readonly Entry[]) => entries.filter(e => e.status === 'failed')

/** Isi antrean yang dilaporkan ke server untuk daftar syarat Settlement. */
export interface QueueReport {
  pending: number
  failed: number
}

export const queueReport = (entries: readonly Entry[]): QueueReport => ({
  pending: pendingEntries(entries).length,
  failed: failedEntries(entries).length,
})

/** Jarak paling lama antar laporan antrean selama tersambung. */
export const reportEveryMs = 3 * 60_000

/**
 * Perlu melapor bila isi antrean berubah sejak laporan terakhir yang sampai,
 * atau laporan terakhir sudah lebih lama dari reportEveryMs.
 */
export function shouldReport(report: QueueReport, last: { report: QueueReport; at: number } | null, now: number): boolean {
  if (!last) return true
  if (last.report.pending !== report.pending || last.report.failed !== report.failed) return true
  return now - last.at >= reportEveryMs
}

/**
 * Jawaban server: ditolak (pesan dari fungsi database, P0001) atau coba lagi nanti
 * (tidak tersambung, sesi kedaluwarsa, server sibuk).
 */
export function errorKind(error: { code?: string; message?: string } | null | undefined): 'rejected' | 'retry' {
  return error?.code === 'P0001' ? 'rejected' : 'retry'
}

/** Jeda sebelum mencoba lagi: 5 detik, berlipat, paling lama 1 menit. */
export const retryDelay = (attempts: number) => Math.min(60_000, 5_000 * 2 ** Math.max(0, attempts - 1))

/**
 * Entri yang boleh dibuang dari tablet: sudah terkirim, lebih tua dari batas, dan bukan milik
 * shift yang masih terbuka. Entri menunggu dan gagal tidak pernah dibuang.
 */
export function prunable(entries: readonly Entry[], now: Date, keepDays = 14): Entry[] {
  const open = currentShift(entries)?.id
  const limit = now.getTime() - keepDays * 86_400_000
  return entries.filter(e => e.status === 'sent' && e.shift_id !== open && new Date(e.created_at).getTime() < limit)
}

/**
 * Tanggal bisnis untuk shift baru. Hari terbuka yang terakhir diketahui tablet dipakai, kecuali
 * sudah basi: misalnya hari itu ditutup di back office saat tablet offline. Rentangnya sama dengan
 * server (2 hari ke belakang sampai 1 hari ke depan dari jam buka); di luar itu pakai tanggal jam buka.
 */
export function shiftBusinessDate(openDayDate: string | null, at: Date, timeZone: string, cutoffMinutes: number): string {
  const natural = businessDateAt(at, timeZone, cutoffMinutes)
  if (!openDayDate) return natural
  const days = (Date.parse(`${openDayDate}T00:00:00Z`) - Date.parse(`${natural}T00:00:00Z`)) / 86_400_000
  return days >= -2 && days <= 1 ? openDayDate : natural
}

/** Tanggal bisnis menurut jam outlet dikurangi jam ganti hari. Cermin app.business_date_at. */
export function businessDateAt(at: Date, timeZone: string, cutoffMinutes: number): string {
  const shifted = new Date(at.getTime() - cutoffMinutes * 60_000)
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(shifted)
  const get = (type: string) => parts.find(p => p.type === type)!.value
  return `${get('year')}-${get('month')}-${get('day')}`
}
