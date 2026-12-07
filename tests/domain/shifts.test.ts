import { describe, expect, it } from 'vitest'
import { cashDifference, formatBusinessDate } from '../../src/lib/shifts'

describe('shift', () => {
  it('selisih kas: kosong selama shift terbuka', () => {
    expect(cashDifference({ counted_cash: null, expected_cash: null })).toBeNull()
    expect(cashDifference({ counted_cash: 195000, expected_cash: 200000 })).toBe(-5000)
    expect(cashDifference({ counted_cash: 201000, expected_cash: 200000 })).toBe(1000)
  })

  it('tanggal bisnis ditulis tanpa bergeser karena zona waktu', () => {
    expect(formatBusinessDate('2026-12-07')).toBe('7 Desember 2026')
    expect(formatBusinessDate('2027-01-01')).toBe('1 Januari 2027')
  })
})
