import { describe, expect, it } from 'vitest'
import { addDays, average, change, dayCount, resolvePeriod, todayIn } from '../../src/lib/dashboard'

describe('periode ringkasan', () => {
  const today = '2026-12-09'

  it('pilihan cepat', () => {
    expect(resolvePeriod(undefined, today)).toEqual({ period: 'hari-ini', from: today, to: today })
    expect(resolvePeriod('kemarin', today)).toEqual({ period: 'kemarin', from: '2026-12-08', to: '2026-12-08' })
    expect(resolvePeriod('7-hari', today)).toEqual({ period: '7-hari', from: '2026-12-03', to: today })
    expect(resolvePeriod('30-hari', today)).toEqual({ period: '30-hari', from: '2026-11-10', to: today })
    expect(resolvePeriod('bulan-ini', today)).toEqual({ period: 'bulan-ini', from: '2026-12-01', to: today })
    expect(resolvePeriod('bulan-lalu', today)).toEqual({ period: 'bulan-lalu', from: '2026-11-01', to: '2026-11-30' })
    // Pergantian tahun dan Februari kabisat.
    expect(resolvePeriod('bulan-lalu', '2027-01-15')).toEqual({ period: 'bulan-lalu', from: '2026-12-01', to: '2026-12-31' })
    expect(resolvePeriod('bulan-lalu', '2028-03-01')).toEqual({ period: 'bulan-lalu', from: '2028-02-01', to: '2028-02-29' })
  })

  it('rentang bebas yang sah dipakai; yang tidak sah kembali ke Hari Ini', () => {
    expect(resolvePeriod('rentang', today, '2026-11-01', '2026-11-30')).toEqual({ period: 'rentang', from: '2026-11-01', to: '2026-11-30' })
    for (const [from, to] of [
      ['2026-11-30', '2026-11-01'],
      ['2026-12-01', '2026-12-10'],
      ['2025-01-01', '2026-12-01'],
      ['bukan', '2026-12-01'],
      [undefined, undefined],
    ]) {
      expect(resolvePeriod('rentang', today, from, to).period).toBe('hari-ini')
    }
  })

  it('periode bawaan halaman: Laporan memakai Bulan Ini', () => {
    expect(resolvePeriod(undefined, today, undefined, undefined, 'bulan-ini')).toEqual({ period: 'bulan-ini', from: '2026-12-01', to: today })
    expect(resolvePeriod('tidak-dikenal', today, undefined, undefined, 'bulan-ini').period).toBe('bulan-ini')
    expect(resolvePeriod('rentang', today, 'bukan', today, 'bulan-ini').period).toBe('bulan-ini')
    expect(resolvePeriod('hari-ini', today, undefined, undefined, 'bulan-ini').period).toBe('hari-ini')
  })

  it('hitungan tanggal melewati bulan dan tahun', () => {
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31')
    expect(dayCount('2026-11-10', '2026-12-09')).toBe(30)
    expect(todayIn('Asia/Jakarta', new Date('2026-12-09T18:30:00Z'))).toBe('2026-12-10')
    expect(todayIn('Asia/Jakarta', new Date('2026-12-09T16:59:00Z'))).toBe('2026-12-09')
  })

  it('perubahan dan rata-rata', () => {
    expect(change(120, 100)).toBe(20)
    expect(change(50, 100)).toBe(-50)
    expect(change(10, 0)).toBeNull()
    expect(average(45000, 2)).toBe(22500)
    expect(average(0, 0)).toBe(0)
  })
})
