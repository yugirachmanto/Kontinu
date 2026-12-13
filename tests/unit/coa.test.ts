import { describe, expect, it } from 'vitest'
import {
  accountLevel,
  blankCashRowMessage,
  cashAccountName,
  isDefaultProfile,
  isDetailGroup,
  profileFromForm,
  roleGroups,
  roleName,
  splitCashAccountName,
} from '../../src/lib/coa'

const form = (entries: [string, string][]) => {
  const data = new FormData()
  for (const [k, v] of entries) data.append(k, v)
  return data
}

describe('profil keuangan dari form', () => {
  it('membaca bentuk usaha, PKP, rekening berurutan, kanal, dan kanal baru', () => {
    const row = (id: string, kind: string, provider: string, custom: string, note: string): [string, string][] => [
      ['cash_id', id],
      ['cash_kind', kind],
      ['cash_provider', provider],
      ['cash_custom', custom],
      ['cash_note', note],
    ]
    const p = profileFromForm(
      form([
        ['legal_form', 'pt'],
        ['pkp', 'on'],
        ...row('', 'bank', 'BCA', '', ' Operasional '),
        ...row('abc', 'ewallet', 'GoPay', '', ''),
        ...row('', 'bank', '', 'Bank Nagari', ''),
        ...row('', 'bank', '', '', ''),
        ['channel', 'gofood'],
        ['new_channel', ' Maxim Food '],
        ['new_channel', 'maxim food'],
        ['new_channel', ''],
      ]),
    )
    expect(p).toEqual({
      legal_form: 'pt',
      pkp: true,
      cash_accounts: [
        { kind: 'bank', name: 'BCA - Operasional' },
        { id: 'abc', kind: 'ewallet', name: 'GoPay' },
        { kind: 'bank', name: 'Bank Nagari' },
      ],
      channels: ['gofood'],
      new_channels: ['maxim food'],
    })
    expect(isDefaultProfile(p)).toBe(false)
    expect(isDefaultProfile({ new_channels: ['Maxim Food'] })).toBe(false)
  })

  it('nama rekening dipecah lagi untuk form', () => {
    expect(splitCashAccountName('bank', 'BCA - Operasional')).toEqual({ provider: 'BCA', custom: '', note: 'Operasional' })
    expect(splitCashAccountName('bank', 'blu by BCA Digital')).toEqual({ provider: 'blu by BCA Digital', custom: '', note: '' })
    expect(splitCashAccountName('bank', 'Bank Nagari - Gaji')).toEqual({ provider: '', custom: 'Bank Nagari', note: 'Gaji' })
    expect(splitCashAccountName('ewallet', 'GoPay Merchant')).toEqual({ provider: '', custom: 'GoPay Merchant', note: '' })
    expect(cashAccountName('BCA', '')).toBe('BCA')
  })

  it('baris rekening tanpa nama bank ditolak, bukan dilewati diam-diam', () => {
    const row = (provider: string, custom: string, note: string): [string, string][] => [
      ['cash_id', ''],
      ['cash_kind', 'bank'],
      ['cash_provider', provider],
      ['cash_custom', custom],
      ['cash_note', note],
    ]
    expect(blankCashRowMessage(form([...row('BCA', '', ''), ...row('', 'Bank Nagari', '')]))).toBeUndefined()
    expect(blankCashRowMessage(form([...row('BCA', '', ''), ...row('', '', 'Gaji')]))).toMatch(/setiap baris rekening/)
    expect(blankCashRowMessage(form([]))).toBeUndefined()
  })

  it('pencatatan service ikut profil; pendapatan bukan bawaan', () => {
    expect(profileFromForm(form([['service_treatment', 'revenue']])).service_charge_treatment).toBe('revenue')
    expect(profileFromForm(form([['service_treatment', 'lain']])).service_charge_treatment).toBeUndefined()
    expect(isDefaultProfile({ service_charge_treatment: 'revenue' })).toBe(false)
    expect(isDefaultProfile({ service_charge_treatment: 'payable' })).toBe(true)
  })

  it('form kosong sama dengan bawaan', () => {
    expect(isDefaultProfile(profileFromForm(form([['legal_form', 'perorangan']])))).toBe(true)
    expect(profileFromForm(form([['legal_form', 'firma']])).legal_form).toBeUndefined()
  })
})

describe('kode akun', () => {
  it('tingkat dan kelompok rinci', () => {
    expect(['1.0.00.000', '1.1.00.000', '1.1.01.000', '1.1.01.001'].map(accountLevel)).toEqual([0, 1, 2, 3])
    expect(isDetailGroup('6.6.01.000')).toBe(true)
    expect(isDetailGroup('6.6.00.000')).toBe(false)
    expect(isDetailGroup('6.6.01.001')).toBe(false)
  })

  it('setiap peran yang dikelompokkan punya nama', () => {
    for (const role of roleGroups.flatMap(g => g.roles)) expect(roleName[role]).toBeTruthy()
  })
})
