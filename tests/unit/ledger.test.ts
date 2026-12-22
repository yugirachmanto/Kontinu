import { describe, expect, it } from 'vitest'
import { buildTrialBalance, formatBalance, type LedgerAccount, type LedgerUnit } from '../../src/lib/ledger'

const units: LedgerUnit[] = [
  { id: 'u1', kind: 'outlet', code: 'U1', name: 'Satu' },
  { id: 'hq', kind: 'hq', code: 'PUSAT', name: 'Pusat' },
]
const accounts: LedgerAccount[] = [
  { id: 'a1', code: '1.0.00.000', name: 'Aset', parent_id: null, level: 1, is_header: true },
  { id: 'a11', code: '1.1.00.000', name: 'Kas dan Bank', parent_id: 'a1', level: 2, is_header: true },
  { id: 'a111', code: '1.1.01.001', name: 'Kas Kasir', parent_id: 'a11', level: 3, is_header: false },
  { id: 'a112', code: '1.1.01.002', name: 'Kas Kecil', parent_id: 'a11', level: 3, is_header: false },
  { id: 'a4', code: '4.0.00.000', name: 'Pendapatan', parent_id: null, level: 1, is_header: true },
  { id: 'a41', code: '4.1.00.000', name: 'Penjualan', parent_id: 'a4', level: 2, is_header: false },
  { id: 'a9', code: '9.0.00.000', name: 'Tidak Dipakai', parent_id: null, level: 1, is_header: true },
]
const rows = [
  { account_id: 'a111', unit_id: 'u1', debit: '100', credit: '0' },
  { account_id: 'a112', unit_id: 'hq', debit: 50, credit: 0 },
  { account_id: 'a41', unit_id: 'u1', debit: 0, credit: 100 },
  { account_id: 'a41', unit_id: 'hq', debit: 0, credit: 50 },
]

describe('buildTrialBalance', () => {
  it('rinci: induk berisi jumlah anak, akun tanpa jurnal tidak tampil, urutan mengikuti pohon', () => {
    const tb = buildTrialBalance(accounts, units, rows, 'rinci')
    expect(tb.lines.map(l => l.account.code)).toEqual(['1.0.00.000', '1.1.00.000', '1.1.01.001', '1.1.01.002', '4.0.00.000', '4.1.00.000'])
    expect(tb.lines[0]!.values).toEqual([100, 50])
    expect(tb.lines[1]!.total).toBe(150)
    expect(tb.lines.find(l => l.account.id === 'a41')!.values).toEqual([-100, -50])
  })

  it('ringkas: hanya sampai level 2 dengan jumlah yang sama', () => {
    const tb = buildTrialBalance(accounts, units, rows, 'ringkas')
    expect(tb.lines.map(l => l.account.code)).toEqual(['1.0.00.000', '1.1.00.000', '4.0.00.000', '4.1.00.000'])
    expect(tb.lines[1]!.values).toEqual([100, 50])
  })

  it('jumlah debit dan kredit per unit sama untuk jurnal seimbang', () => {
    const tb = buildTrialBalance(accounts, units, rows, 'rinci')
    expect(tb.totalDebit).toEqual([100, 50])
    expect(tb.totalCredit).toEqual([100, 50])
  })

  it('baris untuk akun atau unit yang tidak dikenal diabaikan', () => {
    const tb = buildTrialBalance(accounts, units, [...rows, { account_id: 'x', unit_id: 'u1', debit: 9, credit: 0 }], 'rinci')
    expect(tb.totalDebit).toEqual([100, 50])
  })
})

describe('formatBalance', () => {
  it('kredit dalam kurung dan nol sebagai tanda hubung', () => {
    expect(formatBalance(1500000)).toBe('1.500.000')
    expect(formatBalance(-2500)).toBe('(2.500)')
    expect(formatBalance(0)).toBe('–')
  })
})
