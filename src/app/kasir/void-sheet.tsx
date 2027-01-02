'use client'

import { Minus, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { VoidMade } from '@/components/void-made'
import type { PairedDevice } from '@/lib/devices'
import { formatRupiah } from '@/lib/menu'
import { newId } from '@/lib/id'
import {
  madeDefault,
  refundOptions,
  refundWith,
  remaining,
  voidPlan,
  voidReasonName,
  voidReasons,
  type RefundOption,
  type VoidMeta,
  type VoidReason,
  type VoidSource,
} from '@/lib/void'
import { ApprovalSheet, type PinApproval } from './approval'
import { Sheet } from './sheet'

type Approval = { by: 'own' } | ({ by: 'pin' } & PinApproval)

/**
 * Void satu struk shift ini: semua item atau sebagian. Uang dikembalikan lewat satu metode:
 * tunai dari laci, atau metode non-tunai yang dipakai struk ini. Pesanan online lewat kanal.
 * onSubmit mengirim atau mengantrekan; mengembalikan pesan bila ditolak.
 */
export function VoidSheet({
  device,
  src,
  methods,
  can,
  cashEnabled,
  userId,
  shiftId,
  onSubmit,
  onClose,
}: {
  device: PairedDevice
  src: VoidSource
  /** Semua metode bayar usaha, untuk tunai. */
  methods: readonly RefundOption[]
  /** Kasir ini punya izin Void Penjualan. */
  can: boolean
  /** Tunai aktif di outlet ini. */
  cashEnabled: boolean
  userId: string
  shiftId: string
  onSubmit: (request: Record<string, unknown>, meta: VoidMeta) => Promise<string | null>
  onClose: () => void
}) {
  const open = useMemo(() => src.lines.filter(l => remaining(l) > 0), [src])
  const [all, setAll] = useState(true)
  const [picked, setPicked] = useState<Record<string, number>>({})
  const [reason, setReason] = useState<VoidReason | null>(null)
  const [madeChoice, setMadeChoice] = useState<boolean | null>(null)
  const made = madeChoice ?? madeDefault(reason)
  const [note, setNote] = useState('')
  const [methodId, setMethodId] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const take = useMemo(
    () =>
      all
        ? Object.fromEntries(open.map(l => [l.key, remaining(l)]))
        : Object.fromEntries(Object.entries(picked).filter(([, n]) => n > 0)),
    [all, open, picked],
  )
  const count = Object.values(take).reduce((s, n) => s + n, 0)
  const plan = useMemo(() => (count > 0 ? voidPlan(src, take) : null), [count, src, take])
  const cash = methods.find(m => m.kind === 'cash') ?? null
  const options = useMemo(() => (plan ? refundOptions(src, plan.due, cash, cashEnabled) : []), [cash, cashEnabled, plan, src])
  const method = options.find(o => o.method_id === methodId) ?? options[0] ?? null
  const refund = plan && method ? refundWith(src, plan.due, method) : null

  function step(key: string, delta: number, max: number) {
    setPicked(p => ({ ...p, [key]: Math.min(max, Math.max(0, (p[key] ?? 0) + delta)) }))
    setMessage('')
  }

  function check(): string | null {
    if (!plan || count === 0) return 'Pilih item yang di-void.'
    if (!reason) return 'Pilih alasan void.'
    if (made === null) return 'Pilih apakah pesanannya sudah dibuat.'
    if (reason === 'other' && !note.trim()) return 'Isi catatan untuk alasan Lainnya.'
    if (plan.due > 0 && !method) {
      if (src.online) return 'Metode kanal pesanan ini tidak ditemukan di tablet. Muat ulang kasir saat tersambung.'
      return cashEnabled
        ? 'Tidak ada metode tunai di usaha ini.'
        : 'Tunai tidak aktif di outlet ini, dan tidak ada metode non-tunai struk ini yang sisanya cukup untuk pengembalian.'
    }
    return null
  }

  function start() {
    const problem = check()
    if (problem) return setMessage(problem)
    if (can) return void send({ by: 'own' })
    setAsking(true)
  }

  async function send(approval: Approval) {
    setAsking(false)
    if (!plan || !reason) return
    const given = refund?.given ?? 0
    const voidedAt = new Date().toISOString()
    const request = {
      id: newId(),
      ...src.ref,
      lines: src.lines.filter(l => take[l.key]).map(l => ({ ...l.ref, qty: take[l.key] })),
      reason,
      made,
      note: note.trim() || null,
      approval,
      refunds: refund?.refunds ?? [],
      expected_refund: plan.due,
      voided_at: voidedAt,
      voided_by: userId,
      shift_id: shiftId,
    }
    const meta: VoidMeta = {
      order_id: src.order_id,
      bill_number: src.number,
      kind: plan.full ? 'full' : 'partial',
      refund: given,
      cash: method?.kind === 'cash' ? given : 0,
      method: given > 0 && method ? method.name : '',
      reason,
      voided_at: voidedAt,
      lines: take,
    }
    setBusy(true)
    setMessage('')
    const problem = await onSubmit(request, meta).catch(() => 'Void gagal disimpan di tablet. Coba lagi.')
    setBusy(false)
    if (problem) setMessage(problem)
  }

  if (asking && plan) {
    return (
      <ApprovalSheet
        device={device}
        permission="void_sale"
        action={`Void ${plan.full ? 'struk' : `${count} item dari struk`} ${src.number}: kembali ${formatRupiah(refund?.given ?? 0)}`}
        onApproved={a => void send({ by: 'pin', ...a })}
        onClose={() => setAsking(false)}
      />
    )
  }

  return (
    <Sheet
      title={`Void Struk ${src.number}`}
      onClose={onClose}
      footer={
        <div className="space-y-2">
          {message && (
            <p role="alert" className="small text-error">
              {message}
            </p>
          )}
          <button type="button" className="btn btn-danger-solid btn-block btn-lg" disabled={busy || count === 0} onClick={start}>
            {busy ? 'Menyimpan…' : plan?.full ? 'Void Struk' : `Void ${count} Item`}
          </button>
        </div>
      }
    >
      <div className="flex gap-2" role="radiogroup" aria-label="Yang Di-void">
        {([true, false] as const).map(v => (
          <button
            key={String(v)}
            type="button"
            role="radio"
            aria-checked={all === v}
            className={`btn flex-1 ${all === v ? 'btn-primary' : ''}`}
            onClick={() => {
              setAll(v)
              setMessage('')
            }}
          >
            {v ? 'Semua Item' : 'Pilih Item'}
          </button>
        ))}
      </div>

      <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
        {open.map(l => {
          const left = remaining(l)
          const n = all ? left : (picked[l.key] ?? 0)
          return (
            <li key={l.key} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="min-w-0">
                <span className="block truncate">{l.name}</span>
                <span className="small block text-ink-muted">
                  Sisa {left}
                  {l.voided > 0 && ` · ${l.voided} sudah di-void`}
                  {l.compliment && ' · Compliment'}
                </span>
              </span>
              {all ? (
                <span className="shrink-0 font-mono">×{n}</span>
              ) : (
                <span className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    className="btn btn-icon tip tip-top"
                    data-tip="Kurangi"
                    aria-label={`Kurangi ${l.name}`}
                    disabled={n === 0}
                    onClick={() => step(l.key, -1, left)}
                  >
                    <Minus className="size-4" />
                  </button>
                  <span className="w-8 text-center font-mono" aria-live="polite">
                    {n}
                  </span>
                  <button
                    type="button"
                    className="btn btn-icon tip tip-top"
                    data-tip="Tambah"
                    aria-label={`Tambah ${l.name}`}
                    disabled={n >= left}
                    onClick={() => step(l.key, 1, left)}
                  >
                    <Plus className="size-4" />
                  </button>
                </span>
              )}
            </li>
          )
        })}
      </ul>

      <fieldset>
        <legend className="mb-2">Alasan</legend>
        <div className="grid grid-cols-2 gap-2">
          {voidReasons.map(r => (
            <button
              key={r}
              type="button"
              aria-pressed={reason === r}
              className={`btn ${reason === r ? 'btn-primary' : ''}`}
              onClick={() => {
                setReason(r)
                setMadeChoice(null)
                setMessage('')
              }}
            >
              {voidReasonName[r]}
            </button>
          ))}
        </div>
      </fieldset>

      <VoidMade
        value={made}
        onChange={v => {
          setMadeChoice(v)
          setMessage('')
        }}
      />

      <label className="block">
        Catatan{reason === 'other' ? '' : ' (Opsional)'}
        <input className="field" value={note} onChange={e => setNote(e.target.value)} maxLength={140} placeholder="Misalnya salah pilih menu" />
      </label>

      {plan && (
        <section className="space-y-3 rounded-md border border-line bg-surface-200 p-3">
          <dl>
            <div className="flex justify-between gap-4 py-1">
              <dt className="text-ink-muted">Total Sekarang</dt>
              <dd className="font-mono">{formatRupiah(plan.before.total)}</dd>
            </div>
            <div className="flex justify-between gap-4 py-1">
              <dt className="text-ink-muted">Total Setelah Void</dt>
              <dd className="font-mono">{formatRupiah(plan.after.total)}</dd>
            </div>
            <div className="flex justify-between gap-4 py-1 font-semibold">
              <dt>Dikembalikan</dt>
              <dd className="font-mono">{formatRupiah(refund?.given ?? plan.due)}</dd>
            </div>
          </dl>

          {plan.due === 0 ? (
            <p className="small text-ink-muted">Tidak ada uang yang dikembalikan.</p>
          ) : src.online ? (
            <p className="small text-ink-muted">Pesanan online: dikembalikan lewat {method?.name ?? 'kanal'}.</p>
          ) : (
            <div className="space-y-2">
              <p className="small text-ink-muted">Kembalikan Lewat</p>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Kembalikan Lewat">
                {options.map(o => (
                  <button
                    key={o.method_id}
                    type="button"
                    role="radio"
                    aria-checked={method?.method_id === o.method_id}
                    className={`btn ${method?.method_id === o.method_id ? 'btn-primary' : ''}`}
                    onClick={() => setMethodId(o.method_id)}
                  >
                    {o.name}
                  </button>
                ))}
              </div>
              {refund && refund.rounding !== 0 && (
                <p className="small text-ink-muted">
                  Dibulatkan ke bawah dari {formatRupiah(plan.due)} (pembulatan tunai {formatRupiah(refund.rounding)}).
                </p>
              )}
              {method?.kind === 'cash' && refund && refund.given > 0 && (
                <p className="small text-ink-muted">Ambil {formatRupiah(refund.given)} dari laci shift ini.</p>
              )}
            </div>
          )}
        </section>
      )}
    </Sheet>
  )
}
