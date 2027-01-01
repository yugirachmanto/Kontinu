/** Tahap P2c-1: bentuk data layar pembayaran vendor (hasil fungsi vendor_payables). */

export interface Payables {
  today: string
  invoices: { id: string; vendor_id: string; number: string; invoice_date: string; due_date: string | null; payable: number; paid: number }[]
  /** Rekening hanya terisi bagi yang boleh membayar. */
  vendors: { id: string; name: string; credit: number; bank_name: string | null; bank_account: string | null; bank_holder: string | null }[]
  accounts: { id: string; name: string }[]
  /** Saldo Petty Cash; kosong bila pengguna bukan pemegang atau modalnya belum diisi. */
  petty?: { cash: number; ap: number } | null
  payments: {
    id: string
    kind: 'payment' | 'refund'
    number: string | null
    vendor_id: string
    date: string
    status: 'posted' | 'cancelled'
    amount: number
    excess: number
    proof_path: string | null
    /** Rekening tujuan saat pembayaran bank dicatat. */
    payee?: string | null
    note: string | null
    cancel_reason: string | null
    invoices: string[] | null
    sources: { name: string; amount: number }[]
  }[]
}

/** Jumlah uang dua angka di belakang koma, tanpa sisa pecahan biner. */
export const cents = (value: number) => Math.round(value * 100) / 100
