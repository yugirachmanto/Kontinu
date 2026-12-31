import { describe, expect, it } from 'vitest'
import { parseAmount } from '../../src/lib/receiving'

describe('parseAmount', () => {
  it('membaca koma sebagai desimal dan titik ribuan', () => {
    expect(parseAmount('1.250,5')).toBe(1250.5)
    expect(parseAmount('1250,5')).toBe(1250.5)
    expect(parseAmount('34.000')).toBe(34000)
    expect(parseAmount('1.000.000')).toBe(1000000)
    expect(parseAmount('')).toBe(0)
  })

  it('tidak membesarkan angka yang diketik dengan titik desimal', () => {
    expect(parseAmount('0.5')).toBe(0.5)
    expect(parseAmount('1.5')).toBe(1.5)
    expect(parseAmount('0.500')).toBe(0.5)
    expect(parseAmount('12.75')).toBe(12.75)
  })

  it('menolak yang tidak dikenali', () => {
    expect(parseAmount('1.2.3')).toBeNaN()
    expect(parseAmount('abc')).toBeNaN()
  })
})
