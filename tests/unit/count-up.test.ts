import { describe, expect, it } from 'vitest'
import { COUNT_UP_MS, countFrame } from '../../src/lib/count-up'

describe('angka bergerak di kartu Ringkasan', () => {
  it('mulai dari nilai lama, berakhir tepat di nilai baru', () => {
    expect(countFrame(100_000, 250_000, 0)).toBe(100_000)
    expect(countFrame(100_000, 250_000, COUNT_UP_MS)).toBe(250_000)
    expect(countFrame(100_000, 250_000, COUNT_UP_MS + 50)).toBe(250_000)
  })

  it('ease-out: separuh waktu sudah lewat separuh jalan, selalu bilangan bulat', () => {
    const mid = countFrame(0, 1000, COUNT_UP_MS / 2)
    expect(mid).toBeGreaterThan(500)
    expect(mid).toBeLessThan(1000)
    expect(Number.isInteger(countFrame(0, 7, 37))).toBe(true)
  })

  it('arah turun dan nilai sama', () => {
    const v = countFrame(500, 100, COUNT_UP_MS / 2)
    expect(v).toBeLessThan(500)
    expect(v).toBeGreaterThan(100)
    expect(countFrame(42, 42, 10)).toBe(42)
  })
})
