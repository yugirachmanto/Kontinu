export type AuthLink =
  | { kind: 'tokens'; type: 'invite' | 'recovery'; accessToken: string; refreshToken: string }
  | { kind: 'failed' }

/**
 * Tautan bawaan Supabase menaruh hasilnya di bagian `#` alamat.
 * Hanya undangan dan pemulihan sandi yang diterima.
 */
export function parseAuthLink(hash: string): AuthLink | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  if (params.has('error_code') || params.has('error_description')) return { kind: 'failed' }
  const accessToken = params.get('access_token')
  const refreshToken = params.get('refresh_token')
  if (!accessToken || !refreshToken) return null
  const type = params.get('type')
  if (type !== 'invite' && type !== 'recovery') return { kind: 'failed' }
  return { kind: 'tokens', type, accessToken, refreshToken }
}
