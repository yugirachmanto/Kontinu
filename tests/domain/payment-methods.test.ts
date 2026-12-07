import { describe, expect, it } from 'vitest'
import { addableKinds, isAddableKind, isSystemKind, sortMethods } from '../../src/lib/payment-methods'

describe('metode bayar', () => {
  it('tunai dan lewat kanal adalah metode sistem, tidak bisa ditambah', () => {
    expect(isSystemKind('cash')).toBe(true)
    expect(isSystemKind('channel')).toBe(true)
    expect(addableKinds).toEqual(['qris', 'transfer', 'card', 'other'])
    expect(isAddableKind('cash')).toBe(false)
    expect(isAddableKind('qris')).toBe(true)
    expect(isAddableKind('bitcoin')).toBe(false)
  })

  it('urut menurut jenis, lalu nama', () => {
    const sorted = sortMethods([
      { name: 'Lewat Kanal', kind: 'channel' },
      { name: 'QRIS Mandiri', kind: 'qris' },
      { name: 'OVO', kind: 'other' },
      { name: 'QRIS BCA', kind: 'qris' },
      { name: 'Tunai', kind: 'cash' },
    ] as const satisfies { name: string; kind: Parameters<typeof isSystemKind>[0] }[])
    expect(sorted.map(m => m.name)).toEqual(['Tunai', 'QRIS BCA', 'QRIS Mandiri', 'OVO', 'Lewat Kanal'])
  })
})
