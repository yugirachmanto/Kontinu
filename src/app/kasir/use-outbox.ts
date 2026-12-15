'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { cashierError } from '@/lib/cashier'
import type { PairedDevice } from '@/lib/devices'
import { addEntry, deleteEntry, listEntries, putEntry } from '@/lib/offline-db'
import { errorKind, pendingEntries, prunable, queueReport, retryDelay, shouldReport, type Entry, type EntryKind, type QueueReport } from '@/lib/outbox'
import { browserClient } from '@/lib/supabase/browser'

/** Batas tunggu satu kiriman; jaringan yang hampir putus tidak boleh membuat kasir menunggu lama. */
const timeoutMs = 8_000

export type SendResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; kind: 'rejected' | 'retry'; message: string }

const rpcName: Record<EntryKind, string> = { open_shift: 'open_shift', sale: 'record_sale', void: 'void_sale', close_shift: 'close_shift', kitchen: 'send_to_kitchen', table: 'change_table_order' }
const argName: Record<EntryKind, string> = { open_shift: 'shift', sale: 'sale', void: 'request', close_shift: 'shift', kitchen: 'ticket', table: 'request' }

/** Kirim satu perintah kasir ke server. Tidak tersambung atau terlalu lama dianggap "coba lagi". */
export async function sendCommand(device: PairedDevice, kind: EntryKind, payload: Record<string, unknown>): Promise<SendResult> {
  try {
    const { data, error } = await browserClient()
      .rpc(rpcName[kind], { device_token: device.token, [argName[kind]]: payload })
      .abortSignal(AbortSignal.timeout(timeoutMs))
    if (!error) return { ok: true, data: data as Record<string, unknown> }
    const kindOf = errorKind(error)
    // Sesi kedaluwarsa selama offline: segarkan, lalu coba lagi.
    if (kindOf === 'retry' && /JWT|jwt|401/.test(`${error.code} ${error.message}`)) {
      await browserClient().auth.refreshSession().catch(() => undefined)
    }
    return { ok: false, kind: kindOf, message: kindOf === 'rejected' ? error.message : cashierError(error) }
  } catch {
    return { ok: false, kind: 'retry', message: 'Tidak tersambung ke server.' }
  }
}

/**
 * Laporkan isi antrean ke server (daftar syarat Settlement). Gagal melapor diabaikan:
 * laporan berikutnya menyusul, dan tanpa laporan Settlement hanya meminta konfirmasi.
 */
async function sendQueueReport(device: PairedDevice, report: QueueReport): Promise<boolean> {
  try {
    const { error } = await browserClient()
      .rpc('report_queue', { device_token: device.token, pending: report.pending, failed: report.failed })
      .abortSignal(AbortSignal.timeout(timeoutMs))
    return !error
  } catch {
    return false
  }
}

/**
 * Antrean tablet: dimuat dari IndexedDB, dikirim berurutan. Kiriman yang ditolak ditandai
 * gagal dan antrean jalan terus; kiriman yang tidak sampai menghentikan antrean dan dicoba lagi.
 */
export function useOutbox(device: PairedDevice | null) {
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [reachable, setReachable] = useState(true)
  const [sending, setSending] = useState(false)
  const [storageFailed, setStorageFailed] = useState(false)
  const running = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const lastReport = useRef<{ report: QueueReport; at: number } | null>(null)

  const reload = useCallback(async () => {
    const list = await listEntries()
    setEntries(list)
    return list
  }, [])

  const flush = useCallback(async () => {
    if (!device || running.current) return
    running.current = true
    clearTimeout(timer.current)
    setSending(true)
    // Tersambung sampai akhir antrean: hanya saat itu isi antrean dilaporkan ke server.
    let connected = true
    try {
      for (const entry of pendingEntries(await listEntries())) {
        const result = await sendCommand(device, entry.kind, entry.payload)
        if (result.ok) {
          await putEntry({ ...entry, status: 'sent', result: result.data, error: undefined })
          setReachable(true)
        } else if (result.kind === 'rejected') {
          await putEntry({ ...entry, status: 'failed', error: result.message, attempts: entry.attempts + 1 })
          setReachable(true)
        } else {
          const attempts = entry.attempts + 1
          await putEntry({ ...entry, attempts, error: result.message })
          setReachable(false)
          connected = false
          timer.current = setTimeout(() => void flush(), retryDelay(attempts))
          break
        }
      }
    } finally {
      running.current = false
      setSending(false)
      const list = await reload()
      if (connected) {
        const report = queueReport(list)
        if (shouldReport(report, lastReport.current, Date.now()) && (await sendQueueReport(device, report))) {
          lastReport.current = { report, at: Date.now() }
        }
      }
    }
  }, [device, reload])

  /** Simpan ke antrean lalu kirim. */
  const enqueue = useCallback(
    async (entry: Omit<Entry, 'status' | 'attempts' | 'created_at'> & { status?: Entry['status']; result?: Entry['result'] }) => {
      const saved = await addEntry({ status: 'pending', attempts: 0, created_at: new Date().toISOString(), ...entry })
      await reload()
      if (saved.status === 'pending') void flush()
      return saved
    },
    [flush, reload],
  )

  /** Ubah catatan tablet pada entri (misalnya tanda tiket dapur sudah tercetak); status kirim tidak berubah. */
  const annotate = useCallback(
    async (entry: Entry, meta: Entry['meta']) => {
      const current = (await listEntries()).find(e => e.key === entry.key)
      if (current) await putEntry({ ...current, meta })
      await reload()
    },
    [reload],
  )

  /**
   * Laporkan antrean sekarang juga, walau isinya tidak berubah. Dipakai sesudah Tutup Shift:
   * daftar syarat Settlement meminta laporan yang lebih baru dari jam tutup shift, dan tablet
   * sering langsung dimatikan sesudahnya.
   */
  const reportNow = useCallback(() => {
    lastReport.current = null
    void flush()
  }, [flush])

  /** Kirim ulang entri yang ditolak (misalnya setelah izin atau langganan dibereskan). */
  const retry = useCallback(
    async (entry: Entry) => {
      await putEntry({ ...entry, status: 'pending' })
      await reload()
      void flush()
    },
    [flush, reload],
  )

  // Antrean selalu dimuat, juga di tablet yang belum atau sudah tidak terpasang,
  // supaya catatan yang belum terkirim tetap terlihat.
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const list = await listEntries()
        for (const old of prunable(list, new Date())) if (old.key !== undefined) await deleteEntry(old.key)
        if (alive) await reload()
      } catch {
        if (alive) {
          setStorageFailed(true)
          setEntries([])
        }
      }
    })()
    return () => {
      alive = false
    }
  }, [reload])

  useEffect(() => {
    if (!device || storageFailed) return
    // Perangkat baru (dipasang ulang): laporan pertama selalu dikirim.
    lastReport.current = null
    void flush()
    const again = () => void flush()
    window.addEventListener('online', again)
    // Cadangan: event online tidak selalu muncul di tablet.
    const poll = setInterval(again, 30_000)
    return () => {
      window.removeEventListener('online', again)
      clearInterval(poll)
      clearTimeout(timer.current)
    }
  }, [device, flush, storageFailed])

  return { entries, reachable, sending, storageFailed, setReachable, flush, reportNow, enqueue, retry, reload, annotate }
}

export type Outbox = ReturnType<typeof useOutbox>
