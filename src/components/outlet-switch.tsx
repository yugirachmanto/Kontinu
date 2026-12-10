'use client'

import { Store } from 'lucide-react'
import { usePathname, useRouter } from 'next/navigation'
import { Select } from '@/components/select'
import { allOutlets, outletCookie } from '@/lib/outlet-choice'

export interface SwitchOutlet {
  id: string
  code: string
  name: string
  active: boolean
}

/**
 * Pilihan outlet di header, berlaku untuk semua halaman back office usaha ini.
 * Disimpan di cookie supaya halaman server membacanya.
 */
export function OutletSwitch({ businessId, outlets, current }: { businessId: string; outlets: readonly SwitchOutlet[]; current: string }) {
  const router = useRouter()
  const path = usePathname()
  if (outlets.length === 0) return null
  if (outlets.length === 1) {
    const only = outlets[0]!
    return (
      <span className="small flex min-w-0 items-center gap-1.5 text-ink-muted" title={only.name}>
        <Store className="size-4 shrink-0" aria-hidden="true" />
        <span className="font-mono">{only.code}</span>
        <span className="hidden truncate sm:inline">{only.name}</span>
      </span>
    )
  }

  function change(value: string) {
    document.cookie = `${outletCookie(businessId)}=${value}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`
    // Periode dan saringan lain tetap; hari bisnis dan shift milik outlet sebelumnya dibuang.
    const params = new URLSearchParams(window.location.search)
    for (const key of ['outlet', 'hari', 'shift']) params.delete(key)
    const qs = params.toString()
    router.replace(qs ? `${path}?${qs}` : path, { scroll: false })
    router.refresh()
  }

  return (
    <div className="sm:w-64">
      <Select
        key={current}
        label="Outlet"
        hideLabel
        name="outlet"
        defaultValue={current}
        onChange={change}
        buttonClassName="!mt-0 !h-9"
        align="end"
        listClassName="min-w-64"
        options={[
          { value: allOutlets, label: 'Semua Outlet' },
          ...outlets.map(o => ({
            value: o.id,
            label: `${o.code} · ${o.name}`,
            short: o.code,
            hint: o.active ? undefined : 'Nonaktif',
          })),
        ]}
      />
    </div>
  )
}
