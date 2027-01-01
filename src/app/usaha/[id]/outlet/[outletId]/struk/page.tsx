import { ActionForm } from '@/components/action-form'
import { ReceiptFields } from '@/components/receipt-fields'
import { asPaper } from '@/lib/printing/escpos'
import { toReceiptHeader, type ReceiptSettingsRow } from '@/lib/receipt'
import { requireAnyPermission } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'
import { saveReceipt } from './actions'

/** Tab Struk: kepala dan kaki struk pelanggan outlet ini. */
export default async function ReceiptPage({ params }: { params: Promise<{ id: string; outletId: string }> }) {
  const { id, outletId } = await params
  const { supabase } = await requireUser()
  await requireAnyPermission(supabase, id, ['manage_receipt'], `/usaha/${id}/outlet/${outletId}`)
  const [settings, outlet, business, canEdit] = await Promise.all([
    supabase
      .from('receipt_settings')
      .select('address, phone, tax_id, footer, logo, logo_width, logo_height')
      .eq('outlet_id', outletId)
      .maybeSingle(),
    supabase.from('outlets').select('name, receipt_paper_mm').eq('id', outletId).maybeSingle(),
    supabase.from('businesses').select('name').eq('id', id).maybeSingle(),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_receipt' }),
  ])
  // Outlet sudah diperiksa di layout tab; setiap outlet selalu punya satu baris pengaturan.
  if (settings.error || !settings.data) throw new Error('Data tidak bisa dimuat')
  const header = toReceiptHeader(settings.data as ReceiptSettingsRow)
  const names = { business: (business.data?.name as string) ?? '', outlet: (outlet.data?.name as string) ?? '' }

  if (canEdit.data !== true) {
    const items: [string, string][] = [
      ['Logo', header.logo ? 'Ada' : 'Tidak Ada'],
      ['Alamat', header.address || '—'],
      ['Telepon', header.phone || '—'],
      ['NPWP', header.taxId || '—'],
      ['Teks Penutup', header.footer || 'Terima kasih'],
    ]
    return (
      <div className="space-y-4">
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Anda hanya bisa melihat. Izin atur struk diberikan pemilik usaha.
        </p>
        <dl className="card max-w-xl divide-y divide-line py-0">
          {items.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4 py-3">
              <dt className="text-ink-muted">{label}</dt>
              <dd className="whitespace-pre-line text-right font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    )
  }

  return (
    <div className="max-w-5xl space-y-4">
      <p className="small text-ink-muted">
        Nama usaha dan nama outlet selalu dicetak. Isian di bawah ditambahkan ke struk pelanggan outlet ini; yang kosong tidak dicetak.
      </p>
      <section className="card">
        <ActionForm action={saveReceipt} submit="Simpan Pengaturan">
          <input type="hidden" name="business" value={id} />
          <input type="hidden" name="outlet" value={outletId} />
          <ReceiptFields business={names.business} outlet={names.outlet} initial={header} paper={asPaper(outlet.data?.receipt_paper_mm)} />
        </ActionForm>
      </section>
    </div>
  )
}
