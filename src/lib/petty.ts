/** Tahap P2c-2: bentuk data layar Petty Cash (hasil fungsi petty_cash_view). */

export type EntryKind = 'opening' | 'expense' | 'payment' | 'topup' | 'count' | 'void'
export type EntryStatus = 'posted' | 'pending' | 'approved' | 'rejected' | 'cancelled'
export type TopupStatus = 'requested' | 'approved' | 'rejected' | 'cancelled' | 'void'

export const entryKindLabel: Record<EntryKind, string> = {
  opening: 'Saldo Awal',
  expense: 'Pengeluaran',
  payment: 'Bayar Vendor',
  topup: 'Isi Ulang',
  count: 'Hitung Fisik',
  void: 'Koreksi',
}
export const entryStatusLabel: Partial<Record<EntryStatus, string>> = {
  pending: 'Menunggu Persetujuan',
  approved: 'Disetujui',
  rejected: 'Ditolak',
  cancelled: 'Dibatalkan',
}
export const topupStatusLabel: Record<TopupStatus, string> = {
  requested: 'Menunggu Persetujuan',
  approved: 'Sudah Ditransfer',
  rejected: 'Ditolak',
  cancelled: 'Dibatalkan',
  void: 'Transfer Dibatalkan',
}

export interface PettyEntry {
  id: string
  number: string
  kind: EntryKind
  date: string
  amount: number
  cash_delta: number
  ap_delta: number
  cash: number
  ap: number
  category: string | null
  /** Nomor GR bila pengeluaran ini biaya tambahan pembelian. */
  receipt: string | null
  note: string | null
  photo_path: string | null
  status: EntryStatus
  reason: string | null
  counted_cash: number | null
  counted_digital: number | null
  by: string | null
}

export interface PettyView {
  today: string
  can: { hold: boolean; approve: boolean; own: boolean; owner: boolean; map: boolean }
  fund: { float: number; ap_limit: number | null } | null
  no_photo_limit: number
  cash: number
  ap: number
  has_entries: boolean
  counted_this_month: boolean
  /** Nama outlet yang belum hitung fisik bulan ini. */
  uncounted: string[]
  categories: { id: string; name: string; account_id: string | null; other: boolean; active: boolean }[]
  /** Penerimaan barang yang bisa diberi biaya tambahan; hanya untuk pemegang. */
  receipts: { id: string; number: string; date: string; vendor: string }[]
  expense_accounts: { id: string; name: string }[]
  bank_accounts: { id: string; name: string }[]
  topups: {
    id: string
    number: string
    amount: number
    ap_part: number
    note: string | null
    status: TopupStatus
    at: string
    by: string | null
    mine: boolean
    decided_by: string | null
    reason: string | null
    self: boolean
    proof_path: string | null
  }[]
  pending: {
    id: string
    number: string
    date: string
    amount: number
    ap: number
    category: string | null
    receipt: string | null
    note: string | null
    photo_path: string | null
    mine: boolean
    by: string | null
  }[]
  entries: PettyEntry[]
}

/** Judul satu pengeluaran: nama kategori, atau biaya tambahan satu GR. */
export function expenseTitle(e: { category: string | null; receipt: string | null }) {
  return e.receipt ? `Biaya Tambahan ${e.receipt}` : e.category
}

/** Uang keluar dan masuk satu mutasi, seperti di mutasi rekening. */
export function entryFlow(e: Pick<PettyEntry, 'kind' | 'amount' | 'cash_delta'>): { out: number; in: number } {
  if (e.kind === 'expense' || e.kind === 'payment') return { out: e.amount, in: 0 }
  if (e.kind === 'count') return { out: Math.max(-e.cash_delta, 0), in: Math.max(e.cash_delta, 0) }
  // Koreksi isi ulang mengeluarkan uang; koreksi pengeluaran mengembalikannya.
  if (e.kind === 'void' && e.cash_delta < 0) return { out: e.amount, in: 0 }
  return { out: 0, in: e.amount }
}
