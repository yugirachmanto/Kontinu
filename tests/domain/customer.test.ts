import { describe, expect, it } from 'vitest'
import { checkIdentity, clampPax, normalizePhone } from '../../src/lib/customer'

describe('identitas pelanggan', () => {
  it('nomor HP dinormalkan ke 62..., sama dengan server', () => {
    expect(normalizePhone('0812-3456-7890')).toBe('6281234567890')
    expect(normalizePhone('+62 812 3456 7890')).toBe('6281234567890')
    expect(normalizePhone('812 3456 7890')).toBe('6281234567890')
    expect(normalizePhone('12345')).toBeNull()
    expect(normalizePhone('0')).toBeNull()
  })

  it('aturan Tidak Ditanya: isian diabaikan', () => {
    expect(checkIdentity('off', 'Budi', '0812')).toEqual({ ok: true, pic_name: null, customer_phone: null, identity_refused: false })
  })

  it('aturan Boleh Dikosongkan: kosong boleh, nomor salah ditolak, 0 berarti menolak', () => {
    expect(checkIdentity('optional', '', '')).toMatchObject({ ok: true, customer_phone: null, identity_refused: false })
    expect(checkIdentity('optional', ' Budi ', '081234567890')).toEqual({ ok: true, pic_name: 'Budi', customer_phone: '6281234567890', identity_refused: false })
    expect(checkIdentity('optional', '', '0812')).toMatchObject({ ok: false })
    expect(checkIdentity('optional', '', '0')).toMatchObject({ ok: true, customer_phone: null, identity_refused: true })
  })

  it('aturan Wajib: tanpa nomor atau 0 tidak bisa diselesaikan', () => {
    expect(checkIdentity('required', 'Budi', '')).toMatchObject({ ok: false })
    expect(checkIdentity('required', '', ' 0 ')).toMatchObject({ ok: true, identity_refused: true })
    expect(checkIdentity('required', '', '081234567890')).toMatchObject({ ok: true, customer_phone: '6281234567890' })
  })

  it('jumlah tamu 1–999', () => {
    expect(clampPax(0)).toBe(1)
    expect(clampPax(1200)).toBe(999)
    expect(clampPax(Number.NaN)).toBe(1)
    expect(clampPax(4)).toBe(4)
  })
})
