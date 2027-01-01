'use client'

import { useState } from 'react'
import { Select } from '@/components/select'
import { paymentMethodLabel } from '@/lib/purchasing'

interface Vendor {
  name: string
  contact_name: string | null
  whatsapp: string | null
  payment_method: string
  term_days: number | null
  bank_name: string | null
  bank_account: string | null
  bank_holder: string | null
  note: string | null
}

/** Isian form vendor; rekening wajib bila cara bayarnya Bank. */
export function VendorFields({ vendor }: { vendor?: Vendor }) {
  const [method, setMethod] = useState(vendor?.payment_method ?? 'bank')
  return (
    <>
      <label className="block">
        Nama Vendor
        <input className="field" name="name" defaultValue={vendor?.name} maxLength={80} autoFocus required />
      </label>
      <label className="block">
        Nama Kontak
        <input className="field" name="contact_name" defaultValue={vendor?.contact_name ?? ''} maxLength={80} />
      </label>
      <label className="block">
        Nomor WhatsApp
        <input className="field" name="whatsapp" inputMode="tel" defaultValue={vendor?.whatsapp ? `+${vendor.whatsapp}` : ''} />
        <span className="hint">Misalnya 0812 3456 7890. Boleh kosong.</span>
      </label>
      <Select
        label="Cara Bayar Bawaan"
        name="payment_method"
        defaultValue={method}
        onChange={setMethod}
        options={Object.entries(paymentMethodLabel).map(([value, label]) => ({ value, label }))}
      />
      <label className="block">
        Tempo (Hari)
        <input className="field" name="term_days" inputMode="numeric" defaultValue={vendor?.term_days ?? ''} />
        <span className="hint">Kosongkan bila langsung dibayar.</span>
      </label>
      <label className="block">
        Nama Bank
        <input className="field" name="bank_name" defaultValue={vendor?.bank_name ?? ''} maxLength={60} required={method === 'bank'} />
      </label>
      <label className="block">
        Nomor Rekening
        <input className="field" name="bank_account" inputMode="numeric" defaultValue={vendor?.bank_account ?? ''} maxLength={40} required={method === 'bank'} />
      </label>
      <label className="block">
        Atas Nama
        <input className="field" name="bank_holder" defaultValue={vendor?.bank_holder ?? ''} maxLength={80} required={method === 'bank'} />
        {method !== 'bank' && <span className="hint">Rekening boleh kosong untuk Petty Cash.</span>}
      </label>
      <label className="block">
        Catatan
        <input className="field" name="note" defaultValue={vendor?.note ?? ''} maxLength={280} />
      </label>
    </>
  )
}
