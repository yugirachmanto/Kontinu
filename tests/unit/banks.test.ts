import { describe, expect, it } from 'vitest'
import { bankChoice, banks, otherBank } from '../../src/lib/banks'
import { searchOptions } from '../../src/lib/search-options'

describe('daftar bank', () => {
  const options = [...banks.map(b => ({ ...b, label: b.value })), { value: otherBank, label: 'Bank Lain', always: true }]
  const found = (query: string) => searchOptions(options, query).map(o => o.value)

  it('tidak ada nama ganda dan semuanya muat di kolom nama bank', () => {
    expect(new Set(banks.map(b => b.value)).size).toBe(banks.length)
    expect(banks.every(b => b.value.length <= 60)).toBe(true)
  })

  it('dicari lewat singkatan atau nama; yang singkatannya persis paling atas', () => {
    expect(found('BCA')[0]).toBe('Bank Central Asia (BCA)')
    expect(found('central asia')).toEqual(['Bank Central Asia (BCA)', otherBank])
    expect(found('jawa tengah')[0]).toBe('Bank Jateng')
    expect(found('tidak ada')).toEqual([otherBank])
    expect(found('')).toHaveLength(options.length)
  })

  it('nama tersimpan: singkatan dikenali, di luar daftar dianggap Bank Lain', () => {
    expect(bankChoice(null)).toBe('')
    expect(bankChoice('bca')).toBe('Bank Central Asia (BCA)')
    expect(bankChoice('Bank Central Asia (BCA)')).toBe('Bank Central Asia (BCA)')
    expect(bankChoice('BPR Maju')).toBe(otherBank)
  })
})
