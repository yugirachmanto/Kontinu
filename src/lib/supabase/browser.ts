'use client'

import { createBrowserClient } from '@supabase/ssr'
import { publicEnv } from './env'

let client: ReturnType<typeof createBrowserClient> | undefined

/** Klien Supabase di browser, memakai sesi dari cookie yang sama dengan server. Satu per halaman. */
export function browserClient() {
  if (!client) {
    const { url, key } = publicEnv()
    client = createBrowserClient(url, key)
  }
  return client
}
