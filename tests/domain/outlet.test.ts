import { describe, expect, it } from 'vitest'
import { defaultCutoffMinutes, formatCutoff, normalizeOutletCode, parseCutoff } from '../../src/lib/outlet'

describe('kode outlet', () => {
  it.each([
    [' pst1 ', 'PST1'],
    ['AB', 'AB'],
    ['ABCDEFGH', 'ABCDEFGH'],
  ])('menerima "%s"', (input, expected) => expect(normalizeOutletCode(input)).toBe(expected))

  it.each(['A', 'ABCDEFGHI', 'PS-1', 'PS 1', ''])('menolak "%s"', input => expect(normalizeOutletCode(input)).toBeNull())
})

describe('jam ganti hari', () => {
  it.each([
    ['00:00', 0],
    ['04:30', 270],
    ['23:59', 1439],
  ])('%s = %i menit', (text, minutes) => {
    expect(parseCutoff(text)).toBe(minutes)
    expect(formatCutoff(minutes)).toBe(text)
  })

  it.each(['24:00', '4:30', '12:60', 'x'])('menolak "%s"', text => expect(parseCutoff(text)).toBeNull())

  it('outlet baru berganti hari pukul 04:00', () => expect(formatCutoff(defaultCutoffMinutes)).toBe('04:00'))
})
