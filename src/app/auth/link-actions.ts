'use server'

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'

/** Email pemilik token, diperiksa ke server Auth. Belum membuat sesi. */
export async function inspectLink(accessToken: string): Promise<string | null> {
  const supabase = await createClient()
  const { data, error } = await supabase.auth.getUser(accessToken)
  return error ? null : (data.user?.email ?? null)
}

export async function acceptLink(accessToken: string, refreshToken: string): Promise<{ failed: true }> {
  const supabase = await createClient()
  const { error } = await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken })
  if (error) return { failed: true }
  redirect('/atur-sandi')
}
