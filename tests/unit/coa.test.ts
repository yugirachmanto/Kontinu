import { describe, expect, it } from 'vitest'
import { accountLevel, isDefaultProfile, isDetailGroup, profileFromForm, roleGroups, roleName } from '../../src/lib/coa'

const form = (entries: [string, string][]) => {
  const data = new FormData()
  for (const [k, v] of entries) data.append(k, v)
  return data
}

describe('profil keuangan dari form', () => {
  it('membaca bentuk usaha, PKP, rekening berurutan, dan kanal', () => {
    const p = profileFromForm(
      form([
        ['legal_form', 'pt'],
        ['pkp', 'on'],
        ['cash_id', ''],
        ['cash_kind', 'bank'],
        ['cash_name', ' BCA '],
        ['cash_id', 'abc'],
        ['cash_kind', 'ewallet'],
        ['cash_name', 'GoPay'],
        ['cash_id', ''],
        ['cash_kind', 'bank'],
        ['cash_name', '  '],
        ['channel', 'gofood'],
      ]),
    )
    expect(p).toEqual({
      legal_form: 'pt',
      pkp: true,
      cash_accounts: [
        { kind: 'bank', name: 'BCA' },
        { id: 'abc', kind: 'ewallet', name: 'GoPay' },
      ],
      channels: ['gofood'],
    })
    expect(isDefaultProfile(p)).toBe(false)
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
