'use client'

import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { ChannelLogo } from '@/components/channel-logo'
import { cashKindName, legalFormHint, legalFormName, legalForms, type CashKind, type LegalForm } from '@/lib/coa'

export interface CashRow {
  id?: string
  kind: CashKind
  name: string
}

export interface ChannelChoice {
  /** Nilai yang dikirim: id kanal, atau logo untuk usaha yang belum dibuat. */
  value: string
  name: string
  logo: string | null
  checked: boolean
}

interface Props {
  legalForm: LegalForm
  pkp: boolean
  cash: CashRow[]
  channels: ChannelChoice[]
}

let nextKey = 0

/**
 * Isian profil keuangan: dipakai super admin saat mendaftarkan usaha dan pemilik di
 * pengaturan usaha. Semua isian punya bawaan, jadi boleh dibiarkan.
 */
export function FinanceProfileFields({ legalForm, pkp, cash, channels }: Props) {
  const [rows, setRows] = useState(() => cash.map(row => ({ ...row, key: nextKey++ })))
  const add = (kind: CashKind) => setRows(list => [...list, { kind, name: '', key: nextKey++ }])
  const remove = (key: number) => setRows(list => list.filter(row => row.key !== key))

  return (
    <div className="space-y-6">
      <fieldset>
        <legend className="mb-2">Bentuk Usaha</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {legalForms.map(form => (
            <label key={form} className="flex cursor-pointer gap-3 rounded-md border border-line px-3 py-2 hover:bg-surface-100 has-[:checked]:border-brand">
              <input type="radio" name="legal_form" value={form} defaultChecked={form === legalForm} className="check mt-1" />
              <span>
                <span className="font-semibold">{legalFormName[form]}</span>
                <span className="small block text-ink-muted">{legalFormHint[form]}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" role="switch" name="pkp" defaultChecked={pkp} className="switch mt-0.5" />
        <span>
          Pengusaha Kena Pajak (PKP)
          <span className="hint">Akun PPN masukan dan keluaran dinyalakan. PPN keluaran juga menyala bila ada outlet yang memungut PPN.</span>
        </span>
      </label>

      <fieldset>
        <legend className="mb-2">Rekening Bank dan E-Wallet</legend>
        {rows.length > 0 && (
          <ul className="mb-2 space-y-2">
            {rows.map(row => (
              <li key={row.key} className="flex items-center gap-2">
                <input type="hidden" name="cash_id" value={row.id ?? ''} />
                <input type="hidden" name="cash_kind" value={row.kind} />
                <span className="tag w-20 shrink-0 justify-center">{cashKindName[row.kind]}</span>
                <input
                  className="field mt-0 flex-1"
                  name="cash_name"
                  defaultValue={row.name}
                  maxLength={80}
                  required
                  aria-label={`Nama rekening ${cashKindName[row.kind]}`}
                  placeholder={row.kind === 'bank' ? 'Misalnya BCA Operasional' : 'Misalnya GoPay Merchant'}
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-icon tip tip-left text-error"
                  aria-label="Hapus rekening"
                  data-tip="Hapus Rekening"
                  onClick={() => remove(row.key)}
                >
                  <Trash2 className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" onClick={() => add('bank')}>
            <Plus className="size-4" />
            Tambah Bank
          </button>
          <button type="button" className="btn" onClick={() => add('ewallet')}>
            <Plus className="size-4" />
            Tambah E-Wallet
          </button>
        </div>
        <span className="hint">
          Tiap rekening menjadi akun kas sendiri. Bank pertama dipakai untuk metode Transfer Bank. Cukup nama bank dan kegunaannya,
          tanpa nomor rekening.
        </span>
      </fieldset>

      <fieldset>
        <legend className="mb-2">Kanal Online yang Dipakai</legend>
        <ul className="divide-y divide-line rounded-md border border-line">
          {channels.map(channel => (
            <li key={channel.value}>
              <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-surface-100">
                <input type="checkbox" name="channel" value={channel.value} defaultChecked={channel.checked} className="check" />
                <ChannelLogo logo={channel.logo} name={channel.name} size={28} />
                <span className="flex-1">{channel.name}</span>
              </label>
            </li>
          ))}
        </ul>
        <span className="hint">Tiap kanal punya akun piutang sendiri. Kanal yang aktif di outlet selalu ikut menyala.</span>
      </fieldset>
    </div>
  )
}
