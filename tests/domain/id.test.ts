import { afterEach, describe, expect, it, vi } from 'vitest'
import { newId } from '../../src/lib/id'

const uuid4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('ID baru', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('memakai crypto.randomUUID bila ada', () => {
    expect(newId()).toMatch(uuid4)
  })

  it('tanpa crypto.randomUUID (halaman http): tetap UUID versi 4 dan tidak kembar', () => {
    const real = globalThis.crypto
    vi.stubGlobal('crypto', { getRandomValues: real.getRandomValues.bind(real) })
    const ids = Array.from({ length: 1000 }, newId)
    for (const id of ids) expect(id).toMatch(uuid4)
    expect(new Set(ids).size).toBe(1000)
  })
})
