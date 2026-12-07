'use client'

import { Delete, Lock } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { PairedDevice } from '@/lib/devices'
import { getValue, setValue } from '@/lib/offline-db'
import {
  afterFailure,
  approversFor,
  checkPin,
  lockedMinutes,
  maxFailures,
  noLock,
  pinLength,
  type ApprovalPermission,
  type Approver,
  type PinLock,
} from '@/lib/pin'
import { browserClient } from '@/lib/supabase/browser'
import { Sheet } from './sheet'

const approversKey = (device: PairedDevice) => `approvers:${device.device_id}`
const lockKey = (device: PairedDevice, user: string) => `pinlock:${device.device_id}:${user}`

/** Perbarui salinan penyetuju di tablet. Gagal (offline) dibiarkan: salinan lama tetap dipakai. */
export async function refreshApprovers(device: PairedDevice) {
  try {
    const { data, error } = await browserClient()
      .rpc('device_approvers', { device_token: device.token })
      .abortSignal(AbortSignal.timeout(8_000))
    if (!error && Array.isArray(data)) await setValue(approversKey(device), data as Approver[])
  } catch {
    // Tidak tersambung.
  }
}

export interface PinApproval {
  approver_id: string
  approver_name: string
  approved_at: string
}

/**
 * Minta persetujuan dengan PIN: pilih nama penyetuju, lalu ketik PIN 6 angka. Diperiksa di tablet,
 * jadi bisa tanpa internet; server memeriksa ulang izin penyetuju saat transaksi terkirim.
 */
export function ApprovalSheet({
  device,
  permission,
  action,
  onApproved,
  onClose,
}: {
  device: PairedDevice
  permission: ApprovalPermission
  /** Aksi yang disetujui, misalnya "Diskon 10% untuk seluruh pesanan". */
  action: string
  onApproved: (approval: PinApproval) => void
  onClose: () => void
}) {
  const [approvers, setApprovers] = useState<Approver[] | null>(null)
  const [chosen, setChosen] = useState<Approver | null>(null)
  const [pin, setPin] = useState('')
  const [lock, setLock] = useState<PinLock>(noLock)
  const [checking, setChecking] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    void getValue<Approver[]>(approversKey(device))
      .catch(() => undefined)
      .then(list => {
        const allowed = approversFor(list ?? [], permission)
        setApprovers(allowed)
        if (allowed.length === 1) void choose(allowed[0]!)
      })
    // Hanya saat dibuka.
  }, [])

  async function choose(approver: Approver) {
    setChosen(approver)
    setPin('')
    setMessage('')
    setLock((await getValue<PinLock>(lockKey(device, approver.user_id)).catch(() => undefined)) ?? noLock)
  }

  const minutes = lockedMinutes(lock, new Date())

  async function press(digit: string) {
    if (!chosen || checking || minutes > 0 || pin.length >= pinLength) return
    const next = pin + digit
    setPin(next)
    setMessage('')
    if (next.length < pinLength) return
    setChecking(true)
    const ok = await checkPin(chosen, next)
    if (ok) {
      await setValue(lockKey(device, chosen.user_id), noLock).catch(() => undefined)
      onApproved({ approver_id: chosen.user_id, approver_name: chosen.name, approved_at: new Date().toISOString() })
      return
    }
    const updated = afterFailure(lock, new Date())
    await setValue(lockKey(device, chosen.user_id), updated).catch(() => undefined)
    setLock(updated)
    setPin('')
    setChecking(false)
    setMessage(updated.until ? '' : `PIN salah. Sisa ${maxFailures - updated.failures} kali sebelum terkunci.`)
  }

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9']

  return (
    <Sheet
      title="Persetujuan"
      onClose={onClose}
      footer={
        <button type="button" className="btn btn-block btn-lg" onClick={onClose}>
          Batal
        </button>
      }
    >
      <p className="rounded-md border border-line bg-surface-200 px-3 py-2">{action}</p>

      {approvers === null ? (
        <p className="small text-ink-muted">Memuat…</p>
      ) : approvers.length === 0 ? (
        <p className="small text-error">
          Belum ada penyetuju dengan PIN untuk aksi ini. Manager atau pemilik perlu mengatur PIN di back office (menu PIN Persetujuan), lalu tablet ini
          perlu tersambung ke internet sekali.
        </p>
      ) : !chosen ? (
        <div className="space-y-2">
          <p className="small text-ink-muted">Siapa yang menyetujui?</p>
          {approvers.map(a => (
            <button key={a.user_id} type="button" className="btn btn-block btn-lg justify-start" onClick={() => void choose(a)}>
              {a.name}
            </button>
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <p>
              PIN <span className="font-semibold">{chosen.name}</span>
            </p>
            {approvers.length > 1 && (
              <button type="button" className="btn btn-ghost" onClick={() => setChosen(null)}>
                Ganti Penyetuju
              </button>
            )}
          </div>

          <div className="flex justify-center gap-3" aria-label={`${pin.length} dari ${pinLength} angka`}>
            {Array.from({ length: pinLength }, (_, i) => (
              <span key={i} className={`size-4 rounded-full border-2 border-ink ${i < pin.length ? 'bg-ink' : ''}`} />
            ))}
          </div>

          {minutes > 0 ? (
            <p role="alert" className="small flex items-center justify-center gap-2 text-error">
              <Lock className="size-4" />
              Salah 5 kali. PIN {chosen.name} terkunci di tablet ini sekitar {minutes} menit lagi.
            </p>
          ) : (
            message && (
              <p role="alert" className="small text-center text-error">
                {message}
              </p>
            )
          )}

          <div className="mx-auto grid max-w-xs grid-cols-3 gap-2">
            {keys.map(k => (
              <button key={k} type="button" className="btn h-14 font-mono text-2xl" disabled={minutes > 0 || checking} onClick={() => void press(k)}>
                {k}
              </button>
            ))}
            <span />
            <button type="button" className="btn h-14 font-mono text-2xl" disabled={minutes > 0 || checking} onClick={() => void press('0')}>
              0
            </button>
            <button
              type="button"
              className="btn tip tip-top h-14"
              data-tip="Hapus Angka"
              aria-label="Hapus Angka"
              disabled={pin.length === 0 || checking}
              onClick={() => setPin(pin.slice(0, -1))}
            >
              <Delete className="size-6" />
            </button>
          </div>
        </div>
      )}
    </Sheet>
  )
}
