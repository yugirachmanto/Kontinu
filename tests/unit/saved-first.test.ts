import { afterEach, describe, expect, it, vi } from 'vitest'
import { SAVED_WAIT_MS, serverOrSaved } from '../../src/lib/saved-first'

describe('serverOrSaved', () => {
  afterEach(() => vi.useRealTimers())

  it('tanpa salinan: menunggu server, dengan pengulangan', async () => {
    const fetchFresh = vi.fn(async () => 'baru')
    expect(await serverOrSaved(undefined, fetchFresh, false)).toEqual({ fresh: 'baru' })
    expect(fetchFresh).toHaveBeenCalledWith(true)
  })

  it('tanpa salinan: galat diteruskan', async () => {
    await expect(serverOrSaved(undefined, () => Promise.reject(new Error('putus')), true)).rejects.toThrow('putus')
  })

  it('tanpa jaringan: salinan langsung, server tidak dihubungi', async () => {
    const fetchFresh = vi.fn(async () => 'baru')
    expect(await serverOrSaved('lama', fetchFresh, false)).toEqual({ saved: 'lama' })
    expect(fetchFresh).not.toHaveBeenCalled()
  })

  it('tersambung: data server, tanpa pengulangan', async () => {
    const fetchFresh = vi.fn(async () => 'baru')
    expect(await serverOrSaved('lama', fetchFresh, true)).toEqual({ fresh: 'baru' })
    expect(fetchFresh).toHaveBeenCalledWith(false)
  })

  it('server gagal: salinan', async () => {
    expect(await serverOrSaved('lama', () => Promise.reject(new Error('putus')), true)).toEqual({ saved: 'lama' })
  })

  it('server tidak menjawab: salinan sesudah batas tunggu', async () => {
    vi.useFakeTimers()
    const result = serverOrSaved('lama', () => new Promise<string>(() => {}), true)
    await vi.advanceTimersByTimeAsync(SAVED_WAIT_MS)
    expect(await result).toEqual({ saved: 'lama' })
  })
})
