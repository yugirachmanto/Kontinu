import 'server-only'
import { resolvePeriod, todayIn, type Period } from '@/lib/dashboard'
import type { ReportData, ReportSlug } from '@/lib/reports'
import { reportKinds } from '@/lib/reports'
import { chosenOutlet } from '@/lib/supabase/outlet'
import type { requireUser } from '@/lib/supabase/server'

type Client = Awaited<ReturnType<typeof requireUser>>['supabase']
export type ReportSearch = { periode?: string; dari?: string; sampai?: string }

export interface LoadedReport {
  businessName: string
  outletLabel: string
  period: Period
  from: string
  to: string
  today: string
  data: ReportData
}

/** Data laporan untuk halaman dan unduhan. Outlet dari pilihan di header; izin diperiksa database. */
export async function loadReport(supabase: Client, id: string, slug: ReportSlug, search: ReportSearch): Promise<LoadedReport | null> {
  const [business, outlets, chosen] = await Promise.all([
    supabase.from('businesses').select('name').eq('id', id).maybeSingle(),
    supabase.from('outlets').select('id, code, name, timezone').eq('business_id', id).order('code'),
    chosenOutlet(id),
  ])
  if (!business.data || outlets.error || !outlets.data.length) return null
  const outlet = outlets.data.find(o => o.id === chosen)
  const today = todayIn(outlet?.timezone ?? outlets.data[0]!.timezone)
  const range = resolvePeriod(search.periode, today, search.dari, search.sampai, 'bulan-ini')
  const result = await supabase.rpc('sales_report', {
    target_business: id,
    target_outlet: outlet?.id ?? null,
    from_date: range.from,
    to_date: range.to,
    report: reportKinds[slug].db,
  })
  if (result.error) throw new Error('Laporan tidak bisa dimuat')
  const data = result.data as ReportData
  return {
    businessName: business.data.name,
    outletLabel: outlet ? `${outlet.code} ${outlet.name}` : `Semua Outlet (${data.outlets})`,
    period: range.period,
    from: range.from,
    to: range.to,
    today,
    data,
  }
}
