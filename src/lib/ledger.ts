/** Neraca Saldo per unit buku (outlet dan Pusat). Angka dari database; di sini hanya disusun untuk tampilan. */

export interface LedgerUnit {
  id: string
  kind: 'outlet' | 'hq'
  code: string
  name: string
}

export interface LedgerRow {
  account_id: string
  unit_id: string
  debit: number | string
  credit: number | string
}

export interface LedgerAccount {
  id: string
  code: string
  name: string
  parent_id: string | null
  level: number
  is_header: boolean
}

export type TrialBalanceMode = 'ringkas' | 'rinci'
export const isTrialBalanceMode = (value: unknown): value is TrialBalanceMode => value === 'ringkas' || value === 'rinci'

export interface TrialBalanceLine {
  account: LedgerAccount
  /** Saldo per unit (debit dikurangi kredit), urut sama dengan units. Debit positif, kredit negatif. */
  values: number[]
  total: number
}

export interface TrialBalance {
  units: LedgerUnit[]
  lines: TrialBalanceLine[]
  /** Jumlah debit dan kredit per unit; sama besar bila jurnalnya seimbang. */
  totalDebit: number[]
  totalCredit: number[]
}

/**
 * Susun Neraca Saldo. Setiap akun induk berisi jumlah anak-anaknya. Ringkas: sampai level 2;
 * Rinci: sampai level terdalam yang dipakai. Akun tanpa jurnal tidak ditampilkan.
 */
export function buildTrialBalance(
  accounts: readonly LedgerAccount[],
  units: readonly LedgerUnit[],
  rows: readonly LedgerRow[],
  mode: TrialBalanceMode,
): TrialBalance {
  const index = new Map(units.map((u, i) => [u.id, i]))
  const byId = new Map(accounts.map(a => [a.id, a]))
  const own = new Map<string, number[]>()
  const totalDebit = units.map(() => 0)
  const totalCredit = units.map(() => 0)
  for (const row of rows) {
    const at = index.get(row.unit_id)
    if (at === undefined || !byId.has(row.account_id)) continue
    const debit = Number(row.debit)
    const credit = Number(row.credit)
    const values = own.get(row.account_id) ?? units.map(() => 0)
    values[at] = values[at]! + debit - credit
    own.set(row.account_id, values)
    totalDebit[at] = totalDebit[at]! + debit
    totalCredit[at] = totalCredit[at]! + credit
  }

  // Jumlah subpohon: dari level terdalam ke atas.
  const sum = new Map<string, number[]>()
  for (const account of [...accounts].sort((a, b) => b.level - a.level)) {
    const mine = sum.get(account.id) ?? units.map(() => 0)
    const values = own.get(account.id)
    if (values) values.forEach((v, i) => (mine[i] = mine[i]! + v))
    sum.set(account.id, mine)
    if (account.parent_id && byId.has(account.parent_id)) {
      const up = sum.get(account.parent_id) ?? units.map(() => 0)
      mine.forEach((v, i) => (up[i] = up[i]! + v))
      sum.set(account.parent_id, up)
    }
  }
  const used = new Set<string>()
  for (const id of own.keys()) {
    for (let at = byId.get(id); at; at = at.parent_id ? byId.get(at.parent_id) : undefined) used.add(at.id)
  }

  const kids = new Map<string | null, LedgerAccount[]>()
  for (const account of accounts) {
    if (!used.has(account.id)) continue
    const key = account.parent_id && byId.has(account.parent_id) ? account.parent_id : null
    kids.set(key, [...(kids.get(key) ?? []), account])
  }
  const maxLevel = mode === 'ringkas' ? 2 : 4
  const lines: TrialBalanceLine[] = []
  const walk = (parent: string | null) => {
    for (const account of (kids.get(parent) ?? []).sort((a, b) => a.code.localeCompare(b.code))) {
      if (account.level <= maxLevel) {
        const values = sum.get(account.id) ?? units.map(() => 0)
        lines.push({ account, values, total: values.reduce((n, v) => n + v, 0) })
      }
      walk(account.id)
    }
  }
  walk(null)
  return { units: [...units], lines, totalDebit, totalCredit }
}

/** Angka akuntansi: kredit dalam kurung, nol sebagai tanda hubung. */
export function formatBalance(value: number): string {
  if (Math.abs(value) < 0.005) return '–'
  const text = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Math.abs(Math.round(value)))
  return value < 0 ? `(${text})` : text
}
