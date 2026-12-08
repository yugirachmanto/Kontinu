import { describe, expect, it } from 'vitest'
import { afterFailure, approversFor, checkPin, hashPin, hashPinPortable, lockedMinutes, newSalt, pinProblem, type Approver } from '../../src/lib/pin'

describe('PIN', () => {
  it('harus 6 angka, bukan angka sama atau berurutan', () => {
    expect(pinProblem('12345')).toMatch(/6 angka/)
    expect(pinProblem('12a456')).toMatch(/6 angka/)
    expect(pinProblem('777777')).toMatch(/diulang/)
    expect(pinProblem('123456')).toMatch(/berurutan/)
    expect(pinProblem('987654')).toMatch(/berurutan/)
    expect(pinProblem('135790')).toBeNull()
    expect(pinProblem('120456')).toBeNull()
  })

  it('hash PBKDF2 cocok dengan vektor uji dan bisa diperiksa', async () => {
    // RFC 7914 bagian 11: PBKDF2-HMAC-SHA256("passwd", "salt", 1, 64); 32 byte pertama.
    expect(await hashPin('passwd', '73616c74', 1)).toBe('55ac046e56e3089fec1691c22544b605f94185216dde0465e68b9d57c20dacbc')
    const salt = newSalt()
    expect(salt).toMatch(/^[0-9a-f]{32}$/)
    const approver = { salt, hash: await hashPin('135790', salt, 1000), iterations: 1000 }
    expect(await checkPin(approver, '135790')).toBe(true)
    expect(await checkPin(approver, '135791')).toBe(false)
    expect(await checkPin(approver, '')).toBe(false)
  })

  it('tanpa Web Crypto (kasir lewat http): hasil sama persis', async () => {
    expect(await hashPinPortable('passwd', '73616c74', 1)).toBe('55ac046e56e3089fec1691c22544b605f94185216dde0465e68b9d57c20dacbc')
    const salt = newSalt()
    expect(await hashPinPortable('135790', salt, 1000)).toBe(await hashPin('135790', salt, 1000))
  })

  it('salah 5 kali mengunci 5 menit; setelah lewat mulai dari nol', () => {
    const now = new Date('2026-12-08T10:00:00Z')
    let lock = afterFailure(undefined, now)
    expect(lock).toEqual({ failures: 1, until: null })
    for (let i = 0; i < 4; i++) lock = afterFailure(lock, now)
    expect(lock.until).toBe('2026-12-08T10:05:00.000Z')
    expect(lockedMinutes(lock, new Date('2026-12-08T10:00:30Z'))).toBe(5)
    expect(lockedMinutes(lock, new Date('2026-12-08T10:04:30Z'))).toBe(1)
    const later = new Date('2026-12-08T10:06:00Z')
    expect(lockedMinutes(lock, later)).toBe(0)
    expect(afterFailure(lock, later)).toEqual({ failures: 1, until: null })
  })

  it('penyetuju disaring per izin', () => {
    const list = [
      { user_id: 'a', permissions: ['give_discount'] },
      { user_id: 'b', permissions: ['give_discount', 'void_sale'] },
    ] as Approver[]
    expect(approversFor(list, 'void_sale').map(a => a.user_id)).toEqual(['b'])
  })
})
