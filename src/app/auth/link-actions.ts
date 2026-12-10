'use server'

import { createClient as createPlainClient } from '@supabase/supabase-js'
import { redirect } from 'next/navigation'
import type { Role } from '@/lib/roles'
import { publicEnv } from '@/lib/supabase/env'
import { createClient } from '@/lib/supabase/server'

export interface LinkOwner {
  email: string
  /** Undangan yang menunggu untuk email ini. */
  invitations: { business_name: string; role: Role }[]
}

/** Pemilik token dan undangannya, diperiksa ke server dengan token itu sendiri. Belum membuat sesi. */
export async function inspectLink(accessToken: string): Promise<LinkOwner | null> {
  const supabase = await createClient()
  const { data, error } = await supabase.auth.getUser(accessToken)
  const email = error ? null : (data.user?.email ?? null)
  if (!email) return null
  const { url, key } = publicEnv()
  const asOwner = createPlainClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  })
  const invitations = await asOwner.rpc('my_invitations')
  return {
    email,
    invitations: ((invitations.data ?? []) as { business_name: string; role: Role }[]).map(i => ({
      business_name: i.business_name,
      role: i.role,
    })),
  }
}

export async function acceptLink(accessToken: string, refreshToken: string, type: 'invite' | 'recovery'): Promise<{ failed: true }> {
  const supabase = await createClient()
  const { error } = await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken })
  if (error) return { failed: true }
  redirect(type === 'invite' ? '/atur-sandi?undangan=1' : '/atur-sandi')
}
