import { describe, expect, it } from 'vitest'
import { asPosMode, posModeName } from '../../src/lib/pos-mode'

describe('mode POS outlet', () => {
  it('hanya simple yang Mode Sederhana; kosong atau salinan lama dianggap Mode Lengkap', () => {
    expect(asPosMode('simple')).toBe('simple')
    expect(asPosMode('full')).toBe('full')
    expect(asPosMode(undefined)).toBe('full')
    expect(asPosMode(null)).toBe('full')
    expect(asPosMode('tablet')).toBe('full')
  })

  it('nama mode memakai istilah instruksi', () => {
    expect(posModeName.simple).toBe('Mode Sederhana')
    expect(posModeName.full).toBe('Mode Lengkap')
  })
})
