import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import { isAdminOnly } from '../../src/lib/supabase/admin-only'

function client({ admin = true, memberships = [] as unknown[], invitations = [] as unknown[], failed = false }) {
  const query = {
    select: () => query,
    eq: () => query,
    limit: async () => ({ data: failed ? null : memberships, error: failed ? new Error('x') : null }),
  }
  return {
    rpc: async (name: string) => ({ data: name === 'am_i_platform_admin' ? admin : invitations, error: null }),
    from: () => query,
  } as unknown as SupabaseClient
}

describe('isAdminOnly', () => {
  it('super admin tanpa keanggotaan dan undangan', async () => {
    expect(await isAdminOnly(client({}), 'u')).toBe(true)
  })
  it('bukan super admin', async () => {
    expect(await isAdminOnly(client({ admin: false }), 'u')).toBe(false)
  })
  it('super admin yang juga anggota usaha tetap bisa memilih', async () => {
    expect(await isAdminOnly(client({ memberships: [{ business_id: 'b' }] }), 'u')).toBe(false)
  })
  it('undangan harus tetap bisa diterima', async () => {
    expect(await isAdminOnly(client({ invitations: [{ id: 'i' }] }), 'u')).toBe(false)
  })
  it('gagal baca keanggotaan: alur biasa', async () => {
    expect(await isAdminOnly(client({ failed: true }), 'u')).toBe(false)
  })
})
