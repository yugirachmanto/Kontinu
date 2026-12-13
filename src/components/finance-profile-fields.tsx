'use client'

import { Plus, Trash2, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { ChannelLogo } from '@/components/channel-logo'
import { Select } from '@/components/select'
import {
  cashKindName,
  cashProviders,
  legalFormHint,
  legalFormName,
  legalForms,
  splitCashAccountName,
  type CashKind,
  type LegalForm,
} from '@/lib/coa'
import { serviceTreatmentName, type ServiceTreatment } from '@/lib/charges'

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
  /** Kanal sudah aktif di outlet; akun piutangnya selalu menyala. */
  inOutlet?: boolean
}

interface Props {
  legalForm: LegalForm
  pkp: boolean
  cash: CashRow[]
  channels: ChannelChoice[]
  /** Pencatatan service charge untuk semua outlet; bawaan titipan karyawan. */
  serviceTreatment?: ServiceTreatment
}

interface CashState {
  key: number
  id?: string
  kind: CashKind
  provider: string
  custom: string
  note: string
  /** Mengetik nama sendiri karena tidak ada di daftar. */
  typing: boolean
}

let nextKey = 0

const otherLabel: Record<CashKind, string> = { bank: 'Bank lain, ketik sendiri', ewallet: 'E-wallet lain, ketik sendiri' }

/**
 * Isian profil keuangan: dipakai super admin saat mendaftarkan usaha dan pemilik di
 * pengaturan usaha. Semua isian punya bawaan, jadi boleh dibiarkan.
 */
export function FinanceProfileFields({ legalForm, pkp, cash, channels, serviceTreatment = 'payable' }: Props) {
  const [rows, setRows] = useState<CashState[]>(() =>
    cash.map(row => {
      const parts = splitCashAccountName(row.kind, row.name)
      return { key: nextKey++, id: row.id, kind: row.kind, ...parts, typing: !parts.provider }
    }),
  )
  const [fresh, setFresh] = useState<{ key: number }[]>([])

  const addCash = (kind: CashKind) => setRows(list => [...list, { key: nextKey++, kind, provider: '', custom: '', note: '', typing: false }])
  const removeCash = (key: number) => setRows(list => list.filter(row => row.key !== key))
  const setTyping = (key: number, typing: boolean) => setRows(list => list.map(row => (row.key === key ? { ...row, typing } : row)))

  return (
    <div className="space-y-8">
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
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

        <fieldset>
          <legend className="mb-2">Pajak</legend>
          <label className="flex cursor-pointer items-start gap-3 rounded-md border border-line px-3 py-2 hover:bg-surface-100">
            <input type="checkbox" role="switch" name="pkp" defaultChecked={pkp} className="switch mt-0.5" />
            <span>
              Pengusaha Kena Pajak (PKP)
              <span className="small block text-ink-muted">
                Akun PPN masukan dan keluaran dinyalakan. PPN keluaran juga menyala bila ada outlet yang memungut PPN.
              </span>
            </span>
          </label>
        </fieldset>
      </div>

      <fieldset>
        <legend className="mb-2">Service Charge Dicatat Sebagai</legend>
        <div className="grid gap-2 sm:grid-cols-2 lg:max-w-xl">
          {(Object.keys(serviceTreatmentName) as ServiceTreatment[]).map(value => (
            <label
              key={value}
              className="flex h-12 cursor-pointer items-center gap-3 rounded-md border border-line px-3 hover:bg-surface-100 has-[:checked]:border-brand"
            >
              <input type="radio" name="service_treatment" value={value} defaultChecked={serviceTreatment === value} className="check" />
              {serviceTreatmentName[value]}
            </label>
          ))}
        </div>
        <span className="hint">
          Titipan: service dibagikan ke karyawan, jadi dicatat sebagai utang. Pendapatan: service milik usaha. Berlaku untuk semua outlet.
        </span>
      </fieldset>

      <fieldset>
        <legend className="mb-2">Rekening Bank dan E-Wallet</legend>
        {rows.length > 0 && (
          <ul className="mb-3 divide-y divide-line rounded-md border border-line">
            {rows.map(row => {
              const kindName = cashKindName[row.kind]
              return (
                <li key={row.key} className="grid items-start gap-2 p-3 md:grid-cols-[6rem_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-center">
                  <input type="hidden" name="cash_id" value={row.id ?? ''} />
                  <input type="hidden" name="cash_kind" value={row.kind} />
                  <span className="tag w-fit md:w-full md:justify-center">{kindName}</span>
                  {row.typing ? (
                    <div className="flex items-center gap-1">
                      <input type="hidden" name="cash_provider" value="" />
                      <input
                        className="field mt-0 flex-1"
                        name="cash_custom"
                        defaultValue={row.custom}
                        maxLength={60}
                        required
                        autoFocus={!row.id}
                        aria-label={`Nama ${kindName}`}
                        placeholder={row.kind === 'bank' ? 'Nama bank' : 'Nama e-wallet'}
                      />
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon tip tip-left"
                        aria-label="Pilih dari daftar"
                        data-tip="Pilih dari Daftar"
                        onClick={() => setTyping(row.key, false)}
                      >
                        <Undo2 className="size-4" />
                      </button>
                    </div>
                  ) : (
                    <div>
                      <input type="hidden" name="cash_custom" value="" />
                      <Select
                        label={`Pilih ${kindName}`}
                        hideLabel
                        name="cash_provider"
                        defaultValue={row.provider}
                        placeholder={row.kind === 'bank' ? 'Pilih bank' : 'Pilih e-wallet'}
                        options={cashProviders[row.kind].map(p => ({ value: p, label: p }))}
                        action={{ label: otherLabel[row.kind], onSelect: () => setTyping(row.key, true) }}
                        buttonClassName="mt-0"
                      />
                    </div>
                  )}
                  <input
                    className="field mt-0"
                    name="cash_note"
                    defaultValue={row.note}
                    maxLength={40}
                    aria-label={`Keterangan ${kindName}`}
                    placeholder="Keterangan, misalnya Operasional (boleh kosong)"
                  />
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon tip tip-left justify-self-end text-error"
                    aria-label="Hapus rekening"
                    data-tip="Hapus Rekening"
                    onClick={() => removeCash(row.key)}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" onClick={() => addCash('bank')}>
            <Plus className="size-4" />
            Tambah Bank
          </button>
          <button type="button" className="btn" onClick={() => addCash('ewallet')}>
            <Plus className="size-4" />
            Tambah E-Wallet
          </button>
        </div>
        <span className="hint">
          Tiap rekening menjadi akun kas sendiri, misalnya &quot;BCA - Operasional&quot;. Bank pertama dipakai untuk metode Transfer Bank.
          Tidak perlu nomor rekening.
        </span>
      </fieldset>

      <fieldset>
        <legend className="mb-2">Kanal Online</legend>
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {channels.map(channel => (
            <li key={channel.value}>
              <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-md border border-line px-3 py-2 hover:bg-surface-100">
                <ChannelLogo logo={channel.logo} name={channel.name} size={28} />
                <span className="flex-1">
                  {channel.name}
                  {channel.inOutlet && <span className="small block text-ink-muted">Aktif di outlet</span>}
                </span>
                {channel.inOutlet && <input type="hidden" name="channel" value={channel.value} />}
                <input
                  type="checkbox"
                  role="switch"
                  name="channel"
                  value={channel.value}
                  defaultChecked={channel.checked || channel.inOutlet}
                  disabled={channel.inOutlet}
                  aria-label={`Pakai ${channel.name}`}
                  className="switch"
                />
              </label>
            </li>
          ))}
          {fresh.map(row => (
            <li key={row.key} className="flex min-h-14 items-center gap-2 rounded-md border border-brand px-3 py-2">
              <input
                className="field mt-0 flex-1"
                name="new_channel"
                maxLength={40}
                autoFocus
                required
                aria-label="Nama kanal baru"
                placeholder="Nama kanal, misalnya Maxim Food"
              />
              <button
                type="button"
                className="btn btn-ghost btn-icon tip tip-left text-error"
                aria-label="Batal tambah kanal"
                data-tip="Batal"
                onClick={() => setFresh(list => list.filter(r => r.key !== row.key))}
              >
                <Trash2 className="size-4" />
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="btn mt-3" onClick={() => setFresh(list => [...list, { key: nextKey++ }])}>
          <Plus className="size-4" />
          Tambah Kanal
        </button>
        <span className="hint">
          Kanal yang dinyalakan punya akun piutang sendiri. Kanal baru langsung menyala; harga dan outlet tempat kanal dipakai diatur di Menu, Kanal
          Online. Kanal yang aktif di outlet selalu menyala.
        </span>
      </fieldset>
    </div>
  )
}
