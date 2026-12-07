import { describe, expect, it } from 'vitest'
import { cleanPairCode, deviceStatus, formatPairCode, formatTime } from '../../src/lib/devices'

const now = new Date('2026-12-07T10:00:00Z')

describe('status perangkat', () => {
  it('dicabut mengalahkan semuanya, lalu terpasang', () => {
    expect(deviceStatus({ paired_at: '2026-12-01T00:00:00Z', revoked_at: '2026-12-02T00:00:00Z' }, null, now)).toBe('revoked')
    expect(deviceStatus({ paired_at: '2026-12-01T00:00:00Z', revoked_at: null }, null, now)).toBe('paired')
  })

  it('belum dipasang: menunggu selama kode berlaku, kedaluwarsa setelahnya atau bila tidak ada kode', () => {
    const device = { paired_at: null, revoked_at: null }
    expect(deviceStatus(device, '2026-12-07T10:05:00Z', now)).toBe('waiting')
    expect(deviceStatus(device, '2026-12-07T09:59:00Z', now)).toBe('expired')
    expect(deviceStatus(device, null, now)).toBe('expired')
  })
})

describe('kode pasang', () => {
  it('ditampilkan dengan tanda hubung dan dibersihkan saat diketik', () => {
    expect(formatPairCode('ABCDEF')).toBe('ABC-DEF')
    expect(cleanPairCode(' abc-def ')).toBe('ABCDEF')
  })

  it('jam mengikuti zona outlet', () => {
    expect(formatTime('2026-12-07T10:05:00Z', 'Asia/Jakarta')).toBe('17.05')
    expect(formatTime('2026-12-07T10:05:00Z', 'Asia/Jayapura')).toBe('19.05')
  })
})
