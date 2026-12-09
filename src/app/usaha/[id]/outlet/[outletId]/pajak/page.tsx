import { ActionForm } from '@/components/action-form'
import { ChargeFields } from '@/components/charge-fields'
import { cashRoundingName, formatRate, isCashRoundingStep, type ChargeRow } from '@/lib/charges'
import { formatRupiah } from '@/lib/menu'
import { requireAnyPermission } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'
import { saveCharges } from './actions'

const yesNo = (value: boolean) => (value ? 'Ya' : 'Tidak')

export default async function ChargesPage({ params }: { params: Promise<{ id: string; outletId: string }> }) {
  const { id, outletId } = await params
  const { supabase } = await requireUser()
  await requireAnyPermission(supabase, id, ['manage_charges'], `/usaha/${id}/outlet/${outletId}`)
  const [settings, canEdit] = await Promise.all([
    supabase
      .from('charge_settings')
      .select('tax_enabled, tax_bps, tax_included, service_enabled, service_bps, service_included, service_taxable, cash_rounding_step, opening_cash, discount_free_bps')
      .eq('outlet_id', outletId)
      .maybeSingle(),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_charges' }),
  ])
  // Outlet sudah diperiksa di layout tab; setiap outlet selalu punya satu baris pengaturan.
  if (settings.error || !settings.data) throw new Error('Data tidak bisa dimuat')
  const row = settings.data as ChargeRow
  const { opening_cash: openingCash, discount_free_bps: discountFreeBps } = settings.data as { opening_cash: number; discount_free_bps: number }

  if (canEdit.data !== true) {
    const items: [string, string][] = [
      ['Pajak', row.tax_enabled ? `${formatRate(row.tax_bps)}%${row.tax_included ? ', sudah termasuk harga' : ''}` : 'Tidak Dikenakan'],
      [
        'Service Charge',
        row.service_enabled ? `${formatRate(row.service_bps)}%${row.service_included ? ', sudah termasuk harga' : ''}` : 'Tidak Dikenakan',
      ],
      ['Service Ikut Dikenai Pajak', yesNo(row.service_taxable)],
      ['Pembulatan Tunai', isCashRoundingStep(row.cash_rounding_step) ? cashRoundingName[row.cash_rounding_step] : '—'],
      ['Modal Awal Bawaan', formatRupiah(openingCash)],
      ['Batas Diskon Tanpa Persetujuan', `${formatRate(discountFreeBps)}%`],
    ]
    return (
      <div className="space-y-4">
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Anda hanya bisa melihat. Izin atur pajak & service diberikan pemilik usaha.
        </p>
        <dl className="card max-w-xl divide-y divide-line py-0">
          {items.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4 py-3">
              <dt className="text-ink-muted">{label}</dt>
              <dd className="font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <p className="small text-ink-muted">Perubahan hanya berlaku untuk pesanan baru; pesanan lama menyimpan tarif saat dibuat.</p>
      <ActionForm action={saveCharges} submit="Simpan Pengaturan">
        <input type="hidden" name="business" value={id} />
        <input type="hidden" name="outlet" value={outletId} />
        <ChargeFields initial={row} openingCash={openingCash} discountFreeBps={discountFreeBps} />
      </ActionForm>
    </div>
  )
}
