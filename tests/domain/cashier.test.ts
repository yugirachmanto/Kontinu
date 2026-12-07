import { describe, expect, it } from 'vitest'
import { cashierError, differenceKind } from '../../src/lib/cashier'

describe('kasir', () => {
  it('pesan dari database ditampilkan, galat lain diganti', () => {
    expect(cashierError({ code: 'P0001', message: 'Masih ada shift terbuka.' })).toBe('Masih ada shift terbuka.')
    expect(cashierError({ code: '42501', message: 'permission denied for function open_shift' })).toMatch(/Coba lagi/)
    expect(cashierError(null)).toBe('')
  })

  it('selisih kas', () => {
    expect(differenceKind(0)).toBe('exact')
    expect(differenceKind(500)).toBe('over')
    expect(differenceKind(-500)).toBe('short')
  })
})
