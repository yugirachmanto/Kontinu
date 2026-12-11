import type { ReactNode } from 'react'
import { AppSplash } from '@/components/app-splash'

export default function KasirLayout({ children }: { children: ReactNode }) {
  return <AppSplash waitForReady>{children}</AppSplash>
}
