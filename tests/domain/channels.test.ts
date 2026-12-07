import { describe, expect, it } from 'vitest'
import { channelPrice } from '../../src/lib/channels'

describe('channelPrice', () => {
  const gofood = { markup_bps: 2000, rounding_step: 500 }

  it('harga dasar dinaikkan lalu dibulatkan ke atas', () => {
    // 18.000 + 20% = 21.600 → 22.000
    expect(channelPrice(18_000, null, gofood)).toBe(22_000)
  })

  it('memakai harga outlet bila ada', () => {
    // 20.000 + 20% = 24.000, sudah kelipatan 500
    expect(channelPrice(18_000, 20_000, gofood)).toBe(24_000)
  })

  it('harga khusus dipakai apa adanya, tanpa pembulatan', () => {
    expect(channelPrice(18_000, 20_000, gofood, 23_250)).toBe(23_250)
  })

  it('tanpa kenaikan dan tanpa pembulatan sama dengan harga sumber', () => {
    expect(channelPrice(18_250, null, { markup_bps: 0, rounding_step: 1 })).toBe(18_250)
  })

  it('kenaikan pecahan rupiah dibulatkan setengah ke atas sebelum kelipatan', () => {
    // 10.005 × 1,125 = 11.255,625 → 11.256 → ke atas Rp100 = 11.300
    expect(channelPrice(10_005, null, { markup_bps: 1250, rounding_step: 100 })).toBe(11_300)
    expect(channelPrice(10_005, null, { markup_bps: 1250, rounding_step: 1 })).toBe(11_256)
  })
})
