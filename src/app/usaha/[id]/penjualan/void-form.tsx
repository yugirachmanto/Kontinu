'use client'

import { Minus, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { ActionForm } from '@/components/action-form'
import { CancelLink } from '@/components/overlay'
import { VoidMade } from '@/components/void-made'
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
  type VoidReason,
  type VoidSource,
} from '@/lib/void'
import { voidBill } from './actions'

/** Void dari back office: pilih item, alasan, dan satu metode pengembalian. */
export function VoidForm({
  business,
  src,
  cash,
  cashEnabled,
  back,
}: {
  business: string
  src: VoidSource
  /** Metode tunai usaha, bila ada. */
  cash: RefundOption | null
  /** Tunai aktif di outlet struk ini. */
  cashEnabled: boolean
  /** Kembali ke rincian struk setelah tersimpan, atau bila batal. */
  back: string
}) {
  const open = useMemo(() => src.lines.filter(l => remaining(l) > 0), [src])
  const [all, setAll] = useState(true)
  const [picked, setPicked] = useState<Record<string, number>>({})
  const [reason, setReason] = useState<VoidReason | null>(null)
  const [madeChoice, setMadeChoice] = useState<boolean | null>(null)
  const made = madeChoice ?? madeDefault(reason)
  const [note, setNote] = useState('')
  const [methodId, setMethodId] = useState<string | null>(null)
  // Satu id per formulir: kiriman ulang tidak mencatat void dua kali.
  const [id] = useState(() => newId())

  const take = useMemo(
    () =>
      all
        ? Object.fromEntries(open.map(l => [l.key, remaining(l)]))
        : Object.fromEntries(Object.entries(picked).filter(([, n]) => n > 0)),
    [all, open, picked],
  )
  const count = Object.values(take).reduce((s, n) => s + n, 0)
  const plan = count > 0 ? voidPlan(src, take) : null
  const options = plan ? refundOptions(src, plan.due, cash, cashEnabled) : []
  const method = options.find(o => o.method_id === methodId) ?? options[0] ?? null
  const refund = plan && method ? refundWith(src, plan.due, method) : null

  const request =
    plan && reason && made !== null
      ? JSON.stringify({
          id,
          ...src.ref,
          lines: src.lines.filter(l => take[l.key]).map(l => ({ ...l.ref, qty: take[l.key] })),
          reason,
          made,
          note: note.trim() || null,
          refunds: refund?.refunds ?? [],
          expected_refund: plan.due,
        })
      : ''

  return (
    <ActionForm
      action={voidBill}
      submit={plan?.full ? 'Void Struk' : `Void ${count} Item`}
      variant="danger-solid"
      extra={<CancelLink href={back} />}
    >
      <input type="hidden" name="business" value={business} />
      <input type="hidden" name="back" value={back} />
      <input type="hidden" name="request" value={request} />

      <div className="flex gap-2" role="radiogroup" aria-label="Yang Di-void">
        {([true, false] as const).map(v => (
          <button
            key={String(v)}
            type="button"
            role="radio"
            aria-checked={all === v}
            className={`btn flex-1 ${all === v ? 'btn-primary' : ''}`}
            onClick={() => setAll(v)}
          >
            {v ? 'Semua Item' : 'Pilih Item'}
          </button>
        ))}
      </div>

      <ul className="divide-y divide-line rounded-md border border-line">
        {open.map(l => {
          const left = remaining(l)
          const n = all ? left : (picked[l.key] ?? 0)
          const set = (v: number) => setPicked(p => ({ ...p, [l.key]: Math.min(left, Math.max(0, v)) }))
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
                  <button type="button" className="btn btn-icon tip tip-top" data-tip="Kurangi" aria-label={`Kurangi ${l.name}`} disabled={n === 0} onClick={() => set(n - 1)}>
                    <Minus className="size-4" />
                  </button>
                  <span className="w-8 text-center font-mono">{n}</span>
                  <button type="button" className="btn btn-icon tip tip-top" data-tip="Tambah" aria-label={`Tambah ${l.name}`} disabled={n >= left} onClick={() => set(n + 1)}>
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
            <button key={r} type="button" aria-pressed={reason === r} className={`btn ${reason === r ? 'btn-primary' : ''}`} onClick={() => {
              setReason(r)
              setMadeChoice(null)
            }}>
              {voidReasonName[r]}
            </button>
          ))}
        </div>
      </fieldset>

      <VoidMade value={made} onChange={setMadeChoice} />

      <label className="block">
        Catatan{reason === 'other' ? '' : ' (Opsional)'}
        <input className="field" value={note} onChange={e => setNote(e.target.value)} maxLength={140} placeholder="Misalnya salah pilih menu" />
      </label>

      {plan && (
        <section className="space-y-3 rounded-md border border-line p-3">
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
              {method?.kind === 'cash' && (
                <p className="small text-ink-muted">Tunai dari back office tidak mengurangi laci shift mana pun.</p>
              )}
            </div>
          )}
        </section>
      )}
      {(!reason || made === null) && <p className="small text-ink-muted">Pilih alasan dan jawab Sudah Dibuat untuk melanjutkan.</p>}
    </ActionForm>
  )
}
