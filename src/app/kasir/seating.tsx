'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { cashierError } from '@/lib/cashier'
import type { PairedDevice } from '@/lib/devices'
import { getValue, setValue } from '@/lib/offline-db'
import type { SeatingBoard } from '@/lib/seating'
import { browserClient } from '@/lib/supabase/browser'

const POLL_MS = 15_000

interface Cached {
  board: SeatingBoard
  at: string
}

export interface SeatingState {
  /** Null: belum dimuat, atau kasir tidak punya izin Atur Tempat Duduk. */
  board: SeatingBoard | null
  /** Waktu status terakhir dari server. */
  at: string | null
  /** Status dari salinan di tablet karena tidak tersambung. */
  stale: boolean
  /** Kasir tidak punya izin Atur Tempat Duduk: fitur tempat duduk disembunyikan. */
  denied: boolean
  refresh: () => Promise<void>
  /** Jalankan aksi tempat duduk di server; mengembalikan pesan kesalahan atau null. */
  act: (fn: 'seat_order' | 'leave_table' | 'table_ready', args: Record<string, unknown>) => Promise<string | null>
}

/** Status meja bersama dari server, disegarkan tiap 15 detik selama layar terlihat. */
export function useSeating(device: PairedDevice, enabled: boolean): SeatingState {
  const key = `seating:${device.device_id}`
  const [board, setBoard] = useState<SeatingBoard | null>(null)
  const [at, setAt] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [denied, setDenied] = useState(false)
  const busy = useRef(false)

  const refresh = useCallback(async () => {
    if (!enabled || busy.current) return
    busy.current = true
    try {
      const { data, error } = await browserClient()
        .rpc('seating_board', { target_outlet: device.outlet_id })
        .abortSignal(AbortSignal.timeout(8_000))
      if (error) {
        if (/tidak punya izin/.test(error.message)) {
          setDenied(true)
          setBoard(null)
        } else {
          setStale(true)
        }
        return
      }
      const now = new Date().toISOString()
      setBoard(data as SeatingBoard)
      setAt(now)
      setStale(false)
      setDenied(false)
      void setValue(key, { board: data as SeatingBoard, at: now }).catch(() => undefined)
    } catch {
      setStale(true)
    } finally {
      busy.current = false
    }
  }, [device.outlet_id, enabled, key])

  useEffect(() => {
    if (!enabled) return
    let alive = true
    void getValue<Cached>(key)
      .catch(() => undefined)
      .then(cached => {
        if (alive && cached) {
          setBoard(b => b ?? cached.board)
          setAt(a => a ?? cached.at)
          setStale(true)
        }
        void refresh()
      })
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, POLL_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [enabled, key, refresh])

  const act = useCallback<SeatingState['act']>(
    async (fn, args) => {
      try {
        const { error } = await browserClient().rpc(fn, args).abortSignal(AbortSignal.timeout(8_000))
        if (error) return cashierError(error)
        return null
      } catch {
        return 'Tidak tersambung. Status meja hanya bisa diubah saat online.'
      } finally {
        await refresh()
      }
    },
    [refresh],
  )

  return { board, at, stale, denied, refresh, act }
}
