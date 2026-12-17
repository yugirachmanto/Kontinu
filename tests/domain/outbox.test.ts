import { describe, expect, it } from 'vitest'
import {
  businessDateAt,
  currentShift,
  errorKind,
  failedEntries,
  localExpectedCash,
  nextQueue,
  nextSeq,
  pendingEntries,
  prunable,
  queueReport,
  reportEveryMs,
  retryDelay,
  shiftBusinessDate,
  shouldReport,
  type Entry,
  type SaleMeta,
} from '../../src/lib/outbox'

const open = (shift: string, status: Entry['status'] = 'sent', result?: Record<string, unknown>): Entry => ({
  kind: 'open_shift',
  shift_id: shift,
  payload: {},
  meta: { business_date: '2026-12-07', opening_cash: 100000, opened_at: '2026-12-07T01:00:00Z' },
  created_at: '2026-12-07T01:00:00Z',
  status,
  attempts: 0,
  result,
})
const close = (shift: string, status: Entry['status'] = 'pending'): Entry => ({
  kind: 'close_shift', shift_id: shift, payload: {}, created_at: '2026-12-07T09:00:00Z', status, attempts: 0,
})
const sale = (shift: string, seq: number, cash: number, status: Entry['status'] = 'pending', queue: number | null = null, date = '2026-12-07'): Entry => ({
  kind: 'sale',
  shift_id: shift,
  payload: {},
  meta: {
    bill_number: `U1-K1-261207-${seq}`, business_date: date, seq, queue_number: queue, total: cash, cash, change: 0,
    cash_rounding: 0, label: 'Makan di Tempat', payment: 'Tunai', ordered_at: '2026-12-07T02:00:00Z',
  } satisfies SaleMeta,
  created_at: '2026-12-07T02:00:00Z',
  status,
  attempts: 0,
})

describe('shift di tablet', () => {
  it('shift terbuka: buka terakhir tanpa tutup; buka yang ditolak tidak dihitung', () => {
    expect(currentShift([])).toBeNull()
    expect(currentShift([open('a', 'pending')])).toMatchObject({ id: 'a', number: null, synced: false, opening_cash: 100000 })
    expect(currentShift([open('a', 'sent', { number: 2, business_date: '2026-12-06', conflict: true })]))
      .toMatchObject({ id: 'a', number: 2, business_date: '2026-12-06', synced: true, conflict: true })
    expect(currentShift([open('a'), close('a')])).toBeNull()
    expect(currentShift([open('a'), close('a'), open('b', 'pending')])?.id).toBe('b')
    expect(currentShift([open('a', 'failed')])).toBeNull()
  })

  it('kas seharusnya: modal + tunai penjualan yang tidak ditolak', () => {
    const entries = [open('a'), sale('a', 1, 15000, 'sent'), sale('a', 2, 20000), sale('a', 3, 9999, 'failed'), sale('b', 1, 5000)]
    expect(localExpectedCash(entries, { id: 'a', opening_cash: 100000 })).toBe(135000)
  })
})

describe('nomor struk dan antrean', () => {
  it('yang terbesar dari tablet dan server; nomor yang ditolak tetap terpakai; per hari bisnis', () => {
    const entries = [sale('a', 4, 1, 'sent', 7), sale('a', 5, 1, 'failed', 8), sale('a', 9, 1, 'sent', 2, '2026-12-06')]
    expect(nextSeq(entries, '2026-12-07')).toBe(6)
    expect(nextSeq(entries, '2026-12-07', 10)).toBe(10)
    expect(nextSeq([], '2026-12-07')).toBe(1)
    expect(nextQueue(entries, '2026-12-07')).toBe(9)
    expect(nextQueue(entries, '2026-12-08', 3)).toBe(3)
  })
})

describe('antrean', () => {
  it('ditolak hanya untuk pesan fungsi database; selain itu coba lagi', () => {
    expect(errorKind({ code: 'P0001', message: 'Outlet ini nonaktif.' })).toBe('rejected')
    expect(errorKind({ code: '', message: 'TypeError: Failed to fetch' })).toBe('retry')
    expect(errorKind({ code: 'PGRST301', message: 'JWT expired' })).toBe('retry')
    expect(errorKind(null)).toBe('retry')
  })

  it('jeda coba lagi berlipat, paling lama satu menit', () => {
    expect([1, 2, 3, 4, 5, 10].map(retryDelay)).toEqual([5000, 10000, 20000, 40000, 60000, 60000])
  })

  it('hanya entri terkirim yang lama dan bukan shift terbuka yang boleh dibuang', () => {
    const old = '2026-11-01T00:00:00Z'
    const entries: Entry[] = [
      { ...sale('lama', 1, 1, 'sent'), created_at: old },
      { ...sale('lama', 2, 1, 'failed'), created_at: old },
      { ...sale('lama', 3, 1, 'pending'), created_at: old },
      { ...open('buka'), created_at: old },
      { ...sale('lama', 4, 1, 'sent'), created_at: '2026-12-06T00:00:00Z' },
    ]
    const now = new Date('2026-12-07T00:00:00Z')
    expect(prunable(entries, now).map(e => (e.meta as SaleMeta | undefined)?.seq)).toEqual([1])
    expect(pendingEntries(entries)).toHaveLength(1)
    expect(failedEntries(entries)).toHaveLength(1)
  })
})

describe('tanggal bisnis', () => {
  it('jam outlet dikurangi jam ganti hari, sama dengan app.business_date_at', () => {
    // 17.30 UTC = 00.30 WIB tanggal 8.
    expect(businessDateAt(new Date('2026-12-07T17:30:00Z'), 'Asia/Jakarta', 0)).toBe('2026-12-08')
    expect(businessDateAt(new Date('2026-12-07T17:30:00Z'), 'Asia/Jakarta', 60)).toBe('2026-12-07')
    expect(businessDateAt(new Date('2026-12-07T16:59:00Z'), 'Asia/Makassar', 0)).toBe('2026-12-08')
  })
})

describe('laporan antrean untuk Settlement', () => {
  it('menghitung yang menunggu dan yang perlu tindakan; yang terkirim tidak', () => {
    const entries = [open('s1', 'sent'), open('s2', 'pending'), open('s3', 'pending'), open('s4', 'failed')]
    expect(queueReport(entries)).toEqual({ pending: 2, failed: 1 })
    expect(queueReport([])).toEqual({ pending: 0, failed: 0 })
  })

  it('melapor saat pertama, saat isi berubah, dan paling lama tiap beberapa menit', () => {
    const empty = { pending: 0, failed: 0 }
    expect(shouldReport(empty, null, 0)).toBe(true)
    const last = { report: empty, at: 1_000 }
    expect(shouldReport(empty, last, 2_000)).toBe(false)
    expect(shouldReport({ pending: 1, failed: 0 }, last, 2_000)).toBe(true)
    expect(shouldReport({ pending: 0, failed: 1 }, last, 2_000)).toBe(true)
    expect(shouldReport(empty, last, 1_000 + reportEveryMs)).toBe(true)
  })
})

describe('tanggal bisnis shift baru', () => {
  // 11 Desember 16.36 WIB.
  const at = new Date('2026-12-11T09:36:00Z')
  it('hari terbuka yang diketahui tablet dipakai selama masih dekat jam buka', () => {
    expect(shiftBusinessDate('2026-12-11', at, 'Asia/Jakarta', 0)).toBe('2026-12-11')
    expect(shiftBusinessDate('2026-12-09', at, 'Asia/Jakarta', 0)).toBe('2026-12-09')
    expect(shiftBusinessDate('2026-12-12', at, 'Asia/Jakarta', 0)).toBe('2026-12-12')
  })
  it('hari basi (sudah ditutup saat tablet offline) diganti tanggal jam buka', () => {
    expect(shiftBusinessDate('2026-12-08', at, 'Asia/Jakarta', 0)).toBe('2026-12-11')
    expect(shiftBusinessDate('2026-12-13', at, 'Asia/Jakarta', 0)).toBe('2026-12-11')
  })
  it('tanpa hari terbuka: tanggal jam buka', () => {
    expect(shiftBusinessDate(null, at, 'Asia/Jakarta', 0)).toBe('2026-12-11')
  })
})
