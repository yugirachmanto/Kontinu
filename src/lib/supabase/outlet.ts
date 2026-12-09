import 'server-only'
import { cookies } from 'next/headers'
import { allOutlets, outletCookie } from '@/lib/outlet-choice'

/** Outlet yang dipilih di header (id), atau null untuk Semua Outlet. Halaman tetap memeriksa aksesnya. */
export async function chosenOutlet(businessId: string): Promise<string | null> {
  const value = (await cookies()).get(outletCookie(businessId))?.value
  return value && value !== allOutlets ? value : null
}
