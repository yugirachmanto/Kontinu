import { describe, expect, it } from 'vitest'
import { parseAuthLink } from '../../src/lib/auth-link'

describe('parseAuthLink', () => {
  it.each(['invite', 'recovery'])('menerima tautan %s', type => {
    expect(parseAuthLink(`#access_token=a&refresh_token=r&type=${type}`)).toEqual({
      kind: 'tokens', type, accessToken: 'a', refreshToken: 'r',
    })
  })

  it.each(['magiclink', 'signup', ''])('menolak jenis "%s"', type => {
    expect(parseAuthLink(`#access_token=a&refresh_token=r&type=${type}`)).toEqual({ kind: 'failed' })
  })

  it('mengenali tautan yang kedaluwarsa', () => {
    expect(parseAuthLink('#error=access_denied&error_code=otp_expired&error_description=x')).toEqual({ kind: 'failed' })
  })

  it.each(['', '#', '#bagian', '#access_token=a&type=invite'])('mengabaikan "%s"', hash => {
    expect(parseAuthLink(hash)).toBeNull()
  })
})
