/** Tahap P2c-1: bentuk data layar pembayaran vendor (hasil fungsi vendor_payables). */

export interface Payables {
  today: string
  invoices: { id: string; vendor_id: string; number: string; invoice_date: string; payable: number; paid: number }[]
  vendors: { id: string; name: string; credit: number }[]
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
    note: string | null
    cancel_reason: string | null
    invoices: string[] | null
    sources: { name: string; amount: number }[]
  }[]
}

/** Jumlah uang dua angka di belakang koma, tanpa sisa pecahan biner. */
export const cents = (value: number) => Math.round(value * 100) / 100
