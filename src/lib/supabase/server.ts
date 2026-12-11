import 'server-only'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { cache } from 'react'
import { publicEnv } from './env'

/** Klien atas nama pengguna yang masuk; seluruh akses tetap dibatasi database. */
export async function createClient() {
  const store = await cookies()
  const { url, key } = publicEnv()
  return createServerClient(url, key, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: list => {
        try {
          list.forEach(({ name, value, options }) => store.set(name, value, options))
        } catch {
          // Server Component tidak boleh menulis cookie; proxy.ts yang menyegarkan sesi.
        }
      },
    },
  })
}

/**
 * Pengguna yang masuk, diperiksa ke server Auth sekali per permintaan: layout dan halaman memakai
 * hasil yang sama (cache), jadi pindah modul tidak menunggu dua kali.
 */
export const requireUser = cache(async () => {
  const supabase = await createClient()
  const { data } = await supabase.auth.getUser()
  if (!data.user) redirect('/masuk')
  return { supabase, user: data.user }
})
