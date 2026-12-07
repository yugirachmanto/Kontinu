'use client'

import { useState } from 'react'
import { formatRate, parseRate } from '@/lib/charges'
import type { PairedDevice } from '@/lib/devices'
import { formatAmount, formatRupiah, parsePrice } from '@/lib/menu'
import {
  discountAmount,
  discountLabel,
  withinLimit,
  type Approval,
  type ComplimentInput,
  type DiscountInput,
  type DiscountMode,
} from '@/lib/sale'
import { ApprovalSheet } from './approval'
import { Sheet } from './sheet'

export interface ComplimentType {
  id: string
  name: string
}

export type Adjustment = { discount: DiscountInput } | { compliment: ComplimentInput } | null

/**
 * Beri diskon atau compliment untuk satu baris, atau untuk seluruh pesanan. Persetujuan dipilih
 * otomatis: dalam batas outlet, izin kasir sendiri, atau PIN penyetuju.
 */
export function AdjustSheet({
  device,
  title,
  base,
  current,
  allowCompliment,
  complimentHint,
  types,
  freeBps,
  can,
  onApply,
  onClose,
}: {
  device: PairedDevice
  /** Misalnya "Kopi Susu ×2" atau "Seluruh Pesanan". */
  title: string
  /** Nilai yang didiskon, dalam rupiah. */
  base: number
  current: Adjustment
  allowCompliment: boolean
  /** Penjelasan compliment, misalnya untuk seluruh pesanan. */
  complimentHint?: string
  types: ComplimentType[]
  freeBps: number
  can: { discount: boolean; compliment: boolean }
  /** Null berarti hapus diskon atau compliment. */
  onApply: (adjustment: Adjustment) => void
  onClose: () => void
}) {
  const existing = current && 'discount' in current ? current.discount : null
  const existingComp = current && 'compliment' in current ? current.compliment : null
  const [kind, setKind] = useState<'discount' | 'compliment'>(existingComp ? 'compliment' : 'discount')
  const [mode, setMode] = useState<DiscountMode>(existing?.mode ?? 'percent')
  const [value, setValue] = useState(
    existing ? (existing.mode === 'percent' ? formatRate(existing.value) : formatAmount(existing.value)) : '',
  )
  const [typeId, setTypeId] = useState(existingComp?.type_id ?? (types.length === 1 ? types[0]!.id : ''))
  const [reason, setReason] = useState(existing?.reason ?? existingComp?.reason ?? '')
  const [message, setMessage] = useState('')
  const [asking, setAsking] = useState<{ permission: 'give_discount' | 'give_compliment'; action: string; apply: (a: Approval) => void } | null>(null)

  const parsed = mode === 'percent' ? parseRate(value) : parsePrice(value)
  const amount = typeof parsed === 'number' && parsed > 0 ? discountAmount(base, { mode, value: parsed }) : 0

  function apply() {
    setMessage('')
    const why = reason.trim()
    if (kind === 'compliment') {
      const type = types.find(t => t.id === typeId)
      if (!type) return setMessage('Pilih jenis compliment.')
      if (!why) return setMessage('Isi alasan compliment.')
      const give = (approval: Approval) => onApply({ compliment: { type_id: type.id, type_name: type.name, reason: why, approval } })
      if (can.compliment) return give({ by: 'own' })
      return setAsking({ permission: 'give_compliment', action: `${type.name}: ${title} (${formatRupiah(base)})`, apply: give })
    }
    if (typeof parsed !== 'number' || parsed <= 0) {
      return setMessage(mode === 'percent' ? 'Isi persen diskon, misalnya 10 atau 12,5.' : 'Isi rupiah diskon, misalnya 5.000.')
    }
    if (amount <= 0) return setMessage('Diskon terlalu kecil: kurang dari Rp1.')
    if (amount > base) return setMessage(`Diskon paling banyak ${formatRupiah(base)}.`)
    if (!why) return setMessage('Isi alasan diskon.')
    const give = (approval: Approval) => onApply({ discount: { mode, value: parsed, reason: why, approval } })
    // Dalam batas outlet tidak perlu persetujuan siapa pun.
    if (withinLimit(amount, base, freeBps)) return give({ by: 'limit' })
    if (can.discount) return give({ by: 'own' })
    setAsking({
      permission: 'give_discount',
      action: `Diskon ${discountLabel({ mode, value: parsed })} untuk ${title}: −${formatRupiah(amount)}`,
      apply: give,
    })
  }

  if (asking) {
    return (
      <ApprovalSheet
        device={device}
        permission={asking.permission}
        action={asking.action}
        onApproved={a => asking.apply({ by: 'pin', ...a })}
        onClose={() => setAsking(null)}
      />
    )
  }

  const limitNote =
    freeBps > 0 ? `Sampai ${formatRate(freeBps)}% tanpa persetujuan.` : 'Setiap diskon perlu persetujuan.'

  return (
    <Sheet
      title={title}
      onClose={onClose}
      footer={
        <div className="space-y-2">
          {message && (
            <p role="alert" className="small text-error">
              {message}
            </p>
          )}
          <div className="flex gap-2">
            {current && (
              <button type="button" className="btn btn-lg text-error" onClick={() => onApply(null)}>
                Hapus {existingComp ? 'Compliment' : 'Diskon'}
              </button>
            )}
            <button type="button" className="btn btn-primary btn-lg flex-1" onClick={apply}>
              {kind === 'compliment' ? 'Beri Compliment' : amount > 0 ? `Beri Diskon −${formatRupiah(amount)}` : 'Beri Diskon'}
            </button>
          </div>
        </div>
      }
    >
      <p className="small text-ink-muted">Nilai {formatRupiah(base)}, sebelum service dan pajak.</p>

      {allowCompliment && (
        <div className="flex gap-2" role="radiogroup" aria-label="Jenis Potongan">
          {(['discount', 'compliment'] as const).map(k => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              className={`btn flex-1 ${kind === k ? 'btn-primary' : ''}`}
              onClick={() => {
                setKind(k)
                setMessage('')
              }}
            >
              {k === 'discount' ? 'Diskon' : 'Compliment'}
            </button>
          ))}
        </div>
      )}

      {kind === 'discount' ? (
        <>
          <div className="flex gap-2" role="radiogroup" aria-label="Bentuk Diskon">
            {(['percent', 'amount'] as const).map(m => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                className={`btn flex-1 ${mode === m ? 'btn-primary' : ''}`}
                onClick={() => {
                  setMode(m)
                  setValue('')
                }}
              >
                {m === 'percent' ? 'Persen' : 'Rupiah'}
              </button>
            ))}
          </div>
          <label className="block">
            {mode === 'percent' ? 'Persen Diskon' : 'Rupiah Diskon'}
            <div className="relative mt-1">
              {mode === 'amount' && (
                <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-ink-muted">Rp</span>
              )}
              <input
                className={`field mt-0 h-14 font-mono text-2xl ${mode === 'amount' ? 'pl-10' : 'pr-9'}`}
                inputMode={mode === 'percent' ? 'decimal' : 'numeric'}
                value={value}
                onChange={e => setValue(e.target.value)}
                placeholder={mode === 'percent' ? '10' : '5.000'}
                autoFocus
              />
              {mode === 'percent' && (
                <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-ink-muted">%</span>
              )}
            </div>
            <span className="hint">
              {amount > 0 && amount <= base ? `Potongan ${formatRupiah(amount)}. ` : ''}
              {limitNote}
            </span>
          </label>
        </>
      ) : (
        <fieldset>
          <legend className="mb-2">Jenis Compliment</legend>
          {complimentHint && <p className="small mb-2 text-ink-muted">{complimentHint}</p>}
          {types.length === 0 ? (
            <p className="small text-error">Belum ada jenis compliment yang aktif. Atur di back office, menu Jenis Compliment.</p>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {types.map(t => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={typeId === t.id}
                  className={`btn h-auto min-h-12 py-2 ${typeId === t.id ? 'btn-primary' : ''}`}
                  onClick={() => setTypeId(t.id)}
                >
                  {t.name}
                </button>
              ))}
            </div>
          )}
          <p className="small mt-2 text-ink-muted">Tidak ditagih, tidak kena service dan pajak. Selalu perlu izin atau PIN penyetuju.</p>
        </fieldset>
      )}

      <label className="block">
        Alasan
        <input
          className="field"
          value={reason}
          onChange={e => setReason(e.target.value)}
          maxLength={140}
          placeholder={kind === 'compliment' ? 'Misalnya tamu owner' : 'Misalnya promo member'}
        />
      </label>
    </Sheet>
  )
}
