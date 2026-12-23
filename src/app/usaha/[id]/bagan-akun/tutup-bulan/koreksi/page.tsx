import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { coaAccess } from '../../access'
import { AdjustingForm } from './adjusting-form'

export default async function AdjustingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, ledger } = await coaAccess(id)
  if (!ledger) notFound()
  const [accounts, units, outlets, status] = await Promise.all([
    supabase.from('coa_accounts').select('id, code, name').eq('business_id', id).eq('is_header', false).eq('active', true).order('code'),
    supabase.from('ledger_units').select('id, kind, outlet_id').eq('business_id', id),
    supabase.from('outlets').select('id, code, name').eq('business_id', id).order('code'),
    supabase.rpc('period_status', { target_business: id }),
  ])
  if (status.error || units.error || accounts.error) notFound()
  const outletName = new Map((outlets.data ?? []).map(o => [o.id, `${o.code} · ${o.name}`]))
  const unitOptions = (units.data ?? [])
    .map(u => ({ value: u.id as string, label: u.kind === 'hq' ? 'Pusat' : (outletName.get(u.outlet_id as string) ?? '?') }))
    .sort((a, b) => (a.label === 'Pusat' ? 1 : b.label === 'Pusat' ? -1 : a.label.localeCompare(b.label)))
  const { open_from: openFrom } = status.data as { open_from: string }

  return (
    <div className="space-y-4">
      <Link href={`/usaha/${id}/bagan-akun/tutup-bulan`} className="small inline-flex items-center gap-1 font-semibold text-brand">
        <ArrowLeft className="size-4" />
        Tutup Bulan
      </Link>
      <p className="small text-ink-muted">
        Adjusting Journal mengoreksi bulan yang sudah Final. Tanggalnya harus di bulan Final (sebelum {openFrom}), alasannya wajib, dan jurnal lama
        tidak berubah. Setiap Adjusting Journal menaikkan versi bulan itu.
      </p>
      <AdjustingForm
        business={id}
        before={openFrom}
        accounts={(accounts.data ?? []).map(a => ({ value: a.id as string, label: `${a.code} · ${a.name}` }))}
        units={unitOptions}
      />
    </div>
  )
}
