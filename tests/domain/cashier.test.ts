import { describe, expect, it } from 'vitest'
import { cashierError, differenceKind, REFRESH_GAP_MS, shouldRefresh } from '../../src/lib/cashier'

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

describe('shouldRefresh', () => {
  it('mengambil ulang setelah jeda cukup', () => {
    expect(shouldRefresh(0, REFRESH_GAP_MS, false)).toBe(true)
  })
  it('tidak mengambil ulang bila baru saja', () => {
    expect(shouldRefresh(1000, 1000 + REFRESH_GAP_MS - 1, false)).toBe(false)
  })
  it('tidak menumpuk bila pengambilan sebelumnya masih berjalan', () => {
    expect(shouldRefresh(0, REFRESH_GAP_MS * 10, true)).toBe(false)
  })
})
