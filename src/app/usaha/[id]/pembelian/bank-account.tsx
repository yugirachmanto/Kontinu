'use client'

import { Check, Copy } from 'lucide-react'
import { useState } from 'react'

export interface VendorBank {
  bank_name?: string | null
  bank_account?: string | null
  bank_holder?: string | null
}

/** Rekening tujuan vendor, dengan tombol salin nomornya. */
export function BankAccount({ vendor }: { vendor: VendorBank }) {
  const [copied, setCopied] = useState(false)
  if (!vendor.bank_account) return <p className="small text-ink-muted">Nomor rekening vendor belum diisi. Isi di menu Vendor.</p>
  const number = vendor.bank_account
  return (
    <div className="flex items-center gap-3 rounded-md border border-line px-4 py-3">
      <p className="min-w-0 flex-1">
        <span className="small block text-ink-muted">Rekening Tujuan</span>
        <span className="block">
          {vendor.bank_name} <span className="font-mono font-semibold">{number}</span>
        </span>
        <span className="small block text-ink-muted">a.n. {vendor.bank_holder}</span>
      </p>
      <button
        type="button"
        className="btn btn-ghost btn-icon tip tip-left"
        data-tip={copied ? 'Tersalin' : 'Salin Nomor'}
        aria-label="Salin Nomor Rekening"
        onClick={async () => {
          await navigator.clipboard?.writeText(number)
          setCopied(true)
        }}
      >
        {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
      </button>
    </div>
  )
}
