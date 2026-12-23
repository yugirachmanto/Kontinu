import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildTrialBalance, isTrialBalanceMode, type LedgerRow, type LedgerUnit, type TrialBalance, type TrialBalanceMode } from '@/lib/ledger'
import { accountColumns, type Account } from '../access'

export interface TrialBalanceSearch {
  outlet?: string
  tampilan?: string
  dari?: string
  sampai?: string
  /** 'sebelum' = tanpa jurnal pembagian biaya Pusat; selain itu semua jurnal. */
  alokasi?: string
}

const isDate = (value: string | undefined): value is string => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value)

export interface LoadedTrialBalance {
  report: TrialBalance
  mode: TrialBalanceMode
  /** Semua unit usaha, untuk pilihan outlet; report.units hanya yang ditampilkan. */
  allUnits: LedgerUnit[]
  unit: string
  from: string
  to: string
  before: boolean
  businessName: string
}

/**
 * Neraca Saldo dari trial_balance. Izin (pemilik, Accounting aktif) diperiksa database;
 * gagal dimuat berarti tidak punya izin atau Accounting belum aktif.
 */
export async function loadTrialBalance(supabase: SupabaseClient, businessId: string, search: TrialBalanceSearch): Promise<LoadedTrialBalance | null> {
  const mode: TrialBalanceMode = isTrialBalanceMode(search.tampilan) ? search.tampilan : 'ringkas'
  const from = isDate(search.dari) ? search.dari : ''
  const to = isDate(search.sampai) ? search.sampai : ''
  const before = search.alokasi === 'sebelum'
  const all = await supabase.rpc('trial_balance', {
    target_business: businessId,
    target_unit: null,
    from_date: from || null,
    to_date: to || null,
    before_allocation: before,
  })
  if (all.error) return null
  const everyone = all.data as { units: LedgerUnit[]; rows: LedgerRow[] }
  const unit = everyone.units.some(u => u.id === search.outlet) ? search.outlet! : 'semua'
  const [accounts, business] = await Promise.all([
    supabase.from('coa_accounts').select(accountColumns).eq('business_id', businessId).order('code'),
    supabase.from('businesses').select('name').eq('id', businessId).maybeSingle(),
  ])
  if (accounts.error) return null
  const units = unit === 'semua' ? everyone.units : everyone.units.filter(u => u.id === unit)
  const rows = unit === 'semua' ? everyone.rows : everyone.rows.filter(r => r.unit_id === unit)
  return {
    report: buildTrialBalance(accounts.data as Account[], units, rows, mode),
    mode,
    allUnits: everyone.units,
    unit,
    from,
    to,
    before,
    businessName: business.data?.name ?? '',
  }
}
