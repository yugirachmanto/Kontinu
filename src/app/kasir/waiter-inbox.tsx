'use client'

import { BellRing } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { cashierError } from '@/lib/cashier'
import { formatTime, type PairedDevice } from '@/lib/devices'
import { formatRupiah } from '@/lib/menu'
import { browserClient } from '@/lib/supabase/browser'
import { newArrivals, waiterSubtotal, type WaiterOrder } from '@/lib/waiter-order'
import type { TableAction } from '@/lib/waiter-table'
import { Sheet } from './sheet'

const POLL_MS = 10_000

/** Bunyi singkat saat pesanan pelayan masuk. Diabaikan bila browser belum mengizinkan suara. */
function chime() {
  try {
    const AudioCtx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const at = ctx.currentTime
    for (const [i, freq] of [880, 1320].entries()) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.0001, at + i * 0.18)
      gain.gain.exponentialRampToValueAtTime(0.3, at + i * 0.18 + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, at + i * 0.18 + 0.16)
      osc.connect(gain).connect(ctx.destination)
      osc.start(at + i * 0.18)
      osc.stop(at + i * 0.18 + 0.17)
    }
    setTimeout(() => void ctx.close().catch(() => undefined), 800)
  } catch {
    // Tanpa suara.
  }
}

export interface WaiterInbox {
  orders: WaiterOrder[]
  /** Permintaan aksi meja dari HP pelayan untuk tablet ini; diterapkan otomatis. */
  actions: TableAction[]
  refresh: () => Promise<void>
  /** Tolak pesanan; mengembalikan pesan kesalahan atau null. */
  reject: (order: WaiterOrder, reason: string) => Promise<string | null>
  /** Tiket pesanan pelayan sudah tercetak: status di HP pelayan jadi Tiket Dicetak. */
  markPrinted: (waiterOrderId: string) => void
  /** Hapus dari daftar setelah diterima, tanpa menunggu pembaruan berikutnya. */
  drop: (waiterOrderId: string) => void
  /** Lapor hasil aksi meja; mengembalikan false bila belum tersampaikan (dicoba lagi nanti). */
  finish: (actionId: string, applied: boolean, reason: string) => Promise<boolean>
}

/**
 * Pesanan pelayan yang menunggu di outlet tablet ini dan permintaan aksi meja untuk tablet ini.
 * Ditanyakan ke server tiap 10 detik selama shift tersambung; sekaligus melapor meja yang
 * terbuka di tablet (`tables`) dan menandai kasir tersambung untuk HP pelayan.
 */
export function useWaiterInbox(device: PairedDevice, enabled: boolean, tables: () => unknown[]): WaiterInbox {
  const [orders, setOrders] = useState<WaiterOrder[]>([])
  const [actions, setActions] = useState<TableAction[]>([])
  const tablesRef = useRef(tables)
  tablesRef.current = tables
  const seen = useRef<Set<string> | null>(null)
  const busy = useRef(false)

  const refresh = useCallback(async () => {
    if (!enabled || busy.current) return
    busy.current = true
    try {
      const { data, error } = await browserClient()
        .rpc('waiter_sync', { device_token: device.token, tables: tablesRef.current() })
        .abortSignal(AbortSignal.timeout(8_000))
      if (error) return
      const result = (data ?? {}) as { orders?: WaiterOrder[]; actions?: TableAction[] }
      const list = result.orders ?? []
      setActions(result.actions ?? [])
      // Pemuatan pertama tidak berbunyi; hanya pesanan yang masuk sesudahnya.
      if (seen.current && newArrivals(seen.current, list).length > 0) chime()
      seen.current = new Set([...(seen.current ?? []), ...list.map(o => o.id)])
      setOrders(list)
    } catch {
      // Tidak tersambung: daftar terakhir tetap tampil.
    } finally {
      busy.current = false
    }
  }, [device.token, enabled])

  useEffect(() => {
    if (!enabled) {
      setOrders([])
      setActions([])
      return
    }
    void refresh()
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, POLL_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [enabled, refresh])

  const reject = useCallback<WaiterInbox['reject']>(
    async (order, reason) => {
      try {
        const { error } = await browserClient()
          .rpc('reject_waiter_order', { device_token: device.token, target: order.id, reason })
          .abortSignal(AbortSignal.timeout(8_000))
        if (error) return cashierError(error)
        setOrders(list => list.filter(o => o.id !== order.id))
        return null
      } catch {
        return 'Tidak tersambung. Coba lagi.'
      } finally {
        void refresh()
      }
    },
    [device.token, refresh],
  )

  const markPrinted = useCallback(
    (waiterOrderId: string) => {
      void browserClient()
        .rpc('mark_waiter_order_printed', { device_token: device.token, target: waiterOrderId })
        .then(
          () => undefined,
          () => undefined,
        )
    },
    [device.token],
  )

  const drop = useCallback((waiterOrderId: string) => setOrders(list => list.filter(o => o.id !== waiterOrderId)), [])

  const finish = useCallback<WaiterInbox['finish']>(
    async (actionId, applied, reason) => {
      try {
        const { error } = await browserClient()
          .rpc('finish_table_action', { device_token: device.token, target: actionId, applied, reason })
          .abortSignal(AbortSignal.timeout(8_000))
        if (error) return false
        setActions(list => list.filter(a => a.id !== actionId))
        return true
      } catch {
        return false
      }
    },
    [device.token],
  )

  return { orders, actions, refresh, reject, markPrinted, drop, finish }
}

/** Tombol Pesanan Pelayan dengan jumlah yang menunggu; hanya tampil bila ada. */
export function WaiterButton({ count, onOpen }: { count: number; onOpen: () => void }) {
  if (count === 0) return null
  return (
    <button type="button" className="btn btn-primary btn-block btn-lg" onClick={onOpen}>
      <BellRing className="size-5" />
      Pesanan Pelayan
      <span className="ml-1 rounded-full bg-surface-100 px-2 text-sm font-bold text-ink">{count}</span>
    </button>
  )
}

/** Daftar pesanan pelayan yang menunggu: Terima dan Cetak, atau Tolak dengan alasan. */
export function WaiterSheet({
  orders,
  timezone,
  busy,
  message,
  onAccept,
  onReject,
  onClose,
}: {
  orders: WaiterOrder[]
  timezone: string
  busy: string | null
  message: { id: string; text: string } | null
  onAccept: (order: WaiterOrder) => void
  onReject: (order: WaiterOrder, reason: string) => void
  onClose: () => void
}) {
  const [rejecting, setRejecting] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  return (
    <Sheet
      title="Pesanan Pelayan"
      onClose={onClose}
      footer={
        <button type="button" className="btn btn-block btn-lg" onClick={onClose}>
          Tutup
        </button>
      }
    >
      {orders.length === 0 && <p className="small text-ink-muted">Tidak ada pesanan yang menunggu.</p>}
      <ul className="space-y-3">
        {orders.map(o => (
          <li key={o.id} className="space-y-3 rounded-md border border-line bg-surface-200 p-3">
            <div>
              <p className="text-lg font-semibold">Meja {o.table_name}</p>
              <p className="small text-ink-muted">
                {o.waiter_name ?? 'Pelayan'} · {formatTime(o.created_at, timezone, true)}
                {o.pax ? ` · ${o.pax} tamu bila meja baru` : ''}
              </p>
            </div>
            <ul className="space-y-1">
              {o.items.map((i, n) => (
                <li key={n} className="small">
                  <span className="font-semibold">
                    {i.qty} × {i.name}
                  </span>
                  {i.modifiers.length > 0 && <span className="text-ink-muted"> · {i.modifiers.map(m => m.name).join(', ')}</span>}
                  {i.note && <span className="block text-ink-muted">Catatan: {i.note}</span>}
                </li>
              ))}
            </ul>
            <p className="small text-ink-muted">Harga menu {formatRupiah(waiterSubtotal(o.items))}, belum pajak dan service.</p>
            {message?.id === o.id && (
              <p role="alert" className="small text-error">
                {message.text}
              </p>
            )}
            {rejecting === o.id ? (
              <div className="space-y-2">
                <label className="small block font-semibold">
                  Alasan (Opsional)
                  <input
                    className="field font-normal"
                    maxLength={140}
                    value={reason}
                    placeholder="Contoh: menu habis"
                    onChange={e => setReason(e.target.value)}
                  />
                </label>
                <div className="flex gap-2">
                  <button type="button" className="btn flex-1" disabled={busy !== null} onClick={() => setRejecting(null)}>
                    Batal
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger flex-1"
                    disabled={busy !== null}
                    onClick={() => {
                      onReject(o, reason)
                      setRejecting(null)
                      setReason('')
                    }}
                  >
                    Tolak Pesanan
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex gap-2">
                <button
                  type="button"
                  className="btn flex-1"
                  disabled={busy !== null}
                  onClick={() => {
                    setReason('')
                    setRejecting(o.id)
                  }}
                >
                  Tolak
                </button>
                <button type="button" className="btn btn-primary flex-[2]" disabled={busy !== null} onClick={() => onAccept(o)}>
                  {busy === o.id ? 'Mengirim…' : 'Terima dan Cetak'}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Sheet>
  )
}
