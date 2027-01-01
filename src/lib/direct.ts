/** Tahap P2c-2: bentuk data layar Terima dan Bayar (hasil fungsi direct_purchase_view). */

export type DirectStatus = 'recorded' | 'pending' | 'approved' | 'rejected'

export const directStatusLabel: Partial<Record<DirectStatus, string>> = {
  pending: 'Menunggu Persetujuan',
  approved: 'Disetujui',
  rejected: 'Ditolak',
}

export interface DirectRow {
  id: string
  number: string
  receipt_id: string
  date: string
  vendor: string
  total: number
  paid: boolean
  source: 'petty' | 'bank' | null
  status: DirectStatus
  reason: string
  photo_path: string
  over: boolean
  cancelled: boolean
  by: string | null
  mine: boolean
  decided_by: string | null
  decision_reason: string | null
  reviewed_by: string | null
}

export interface DirectView {
  today: string
  can: { buy: boolean; bank: boolean; approve: boolean; own: boolean; review: boolean; owner: boolean }
  limit: number | null
  daily_limit: number | null
  vendors: { id: string; name: string; bank_name: string | null; bank_account: string | null; bank_holder: string | null }[]
  bank_accounts: { id: string; name: string }[]
  rows: DirectRow[]
}

export interface DirectReportRow {
  outlet: string
  by: string | null
  count: number
  total: number
  approved: number
  rejected: number
  rejected_total: number
  pending: number
}
