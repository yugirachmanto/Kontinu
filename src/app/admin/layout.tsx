import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { AppShell } from '@/components/app-shell'
import { requireUser } from '@/lib/supabase/server'
import { signOut } from '../masuk/actions'

/** Kerangka yang sama dengan back office usaha, untuk tim Kontinu. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const { supabase, user } = await requireUser()
  const { data: isAdmin } = await supabase.rpc('am_i_platform_admin')
  // Hanya untuk tampilan; create_business dan admin_set_product sendiri menolak bukan super admin.
  if (isAdmin !== true) notFound()

  return (
    <AppShell
      businessName="Admin Kontinu"
      email={user.email ?? ''}
      groups={[
        {
          label: 'Admin',
          items: [
            { href: '/admin', label: 'Daftar Usaha', icon: 'business' },
            { href: '/admin/baru', label: 'Usaha Baru', icon: 'plus' },
            { href: '/admin/ai', label: 'API Key', icon: 'pin' },
          ],
        },
      ]}
      signOut={signOut}
    >
      {children}
    </AppShell>
  )
}
