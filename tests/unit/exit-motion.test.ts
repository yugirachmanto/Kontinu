import { afterEach, describe, expect, it, vi } from 'vitest'
import { playExit, type ExitTarget } from '../../src/lib/exit-motion'

function fakeDialog() {
  const classes: string[] = []
  let listener: ((event: { target: unknown }) => void) | null = null
  const el: ExitTarget = {
    classList: { add: token => classes.push(token) },
    addEventListener: (_type, fn) => {
      listener = fn
    },
  }
  return { el, classes, fire: (target: unknown) => listener?.({ target }) }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('animasi keluar panel dan dialog', () => {
  it('kurangi gerak: langsung selesai tanpa kelas .closing', () => {
    const d = fakeDialog()
    const done = vi.fn()
    playExit(d.el, done, { reduced: true })
    expect(done).toHaveBeenCalledTimes(1)
    expect(d.classes).toEqual([])
  })

  it('menunggu animasi elemen itu sendiri, bukan animasi anaknya, dan selesai sekali saja', () => {
    vi.useFakeTimers()
    const d = fakeDialog()
    const done = vi.fn()
    playExit(d.el, done, { reduced: false })
    expect(d.classes).toEqual(['closing'])
    d.fire({})
    expect(done).not.toHaveBeenCalled()
    d.fire(d.el)
    vi.advanceTimersByTime(1000)
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('tetap selesai lewat batas waktu bila animationend tidak datang', () => {
    vi.useFakeTimers()
    const d = fakeDialog()
    const done = vi.fn()
    playExit(d.el, done, { reduced: false, timeoutMs: 300 })
    vi.advanceTimersByTime(299)
    expect(done).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(done).toHaveBeenCalledTimes(1)
  })
})
