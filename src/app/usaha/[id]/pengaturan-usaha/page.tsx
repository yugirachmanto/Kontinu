import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { FinanceProfileFields, type CashRow } from '@/components/finance-profile-fields'
import { PageTitle } from '@/components/page-title'
import { isServiceTreatment } from '@/lib/charges'
import { isLegalForm } from '@/lib/coa'
import { requireUser } from '@/lib/supabase/server'
import { renameBusiness, saveFinanceProfile } from './actions'

export default async function FinanceProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ simpan?: string }>
}) {
  const { id } = await params
  const { simpan } = await searchParams
  const { supabase, user } = await requireUser()
  const [me, business, cash, channels, accounts, used] = await Promise.all([
    supabase.from('memberships').select('role, active').eq('business_id', id).eq('user_id', user.id).maybeSingle(),
    supabase.from('businesses').select('name, legal_form, pkp, finance_profile_at, service_charge_treatment').eq('id', id).maybeSingle(),
    supabase.from('coa_accounts').select('id, cash_kind, name').eq('business_id', id).not('cash_kind', 'is', null).eq('active', true).order('code'),
    supabase.from('sales_channels').select('id, name, logo').eq('business_id', id).order('name'),
    supabase.from('coa_accounts').select('sales_channel_id, active').eq('business_id', id).not('sales_channel_id', 'is', null),
    supabase.from('outlet_sales_channels').select('channel_id').eq('business_id', id),
  ])
  // Hanya untuk tampilan; database yang menolak bila bukan pemilik.
  if (!(me.data?.role === 'owner' && me.data.active)) notFound()
  if (!business.data || cash.error || channels.error || accounts.error || used.error) throw new Error('Data tidak bisa dimuat')

  // Rekening utama (peran bank_default) ditaruh paling atas, sesuai urutan yang disimpan.
  const primary = await supabase.from('coa_roles').select('account_id').eq('business_id', id).eq('role', 'bank_default').maybeSingle()
  const rows: CashRow[] = cash.data
    .map(a => ({ id: a.id as string, kind: a.cash_kind as CashRow['kind'], name: a.name as string }))
    .sort((a, b) => Number(b.id === primary.data?.account_id) - Number(a.id === primary.data?.account_id))
  const activeChannel = new Set(accounts.data.filter(a => a.active).map(a => a.sales_channel_id as string))
  const inOutlet = new Set(used.data.map(u => u.channel_id as string))
  const legalForm = isLegalForm(business.data.legal_form) ? business.data.legal_form : 'perorangan'

  return (
    <div className="space-y-6">
      <div>
        <PageTitle title="Pengaturan Usaha">
          Nama usaha dan data untuk menyiapkan{' '}
          <Link href={`/usaha/${id}/bagan-akun`} className="font-semibold text-brand underline">
            Bagan Akun
          </Link>{' '}
          usaha. Boleh diubah kapan saja; riwayat akun tetap utuh.
        </PageTitle>
      </div>

      {simpan === 'ok' && (
        <p role="status" className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-brand-strong">
          Profil keuangan tersimpan. Bagan Akun sudah disesuaikan.
        </p>
      )}
      {simpan === 'nama' && (
        <p role="status" className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-brand-strong">
          Nama usaha tersimpan.
        </p>
      )}

      <section className="card">
        <h2 className="heading mb-3">Nama Usaha</h2>
        <ActionForm action={renameBusiness} submit="Simpan Nama Usaha">
          <input type="hidden" name="business" value={id} />
          <label className="block max-w-md">
            Nama Usaha
            <input className="field" name="name" defaultValue={business.data.name as string} required />
          </label>
        </ActionForm>
      </section>

      {!business.data.finance_profile_at && (
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Profil ini masih memakai bawaan: usaha perorangan, bukan PKP, tanpa rekening bank. Periksa lalu simpan bila sudah sesuai.
        </p>
      )}

      <section className="card">
        <h2 className="heading mb-3">Profil Keuangan</h2>
        <ActionForm action={saveFinanceProfile} submit="Simpan Profil Keuangan">
          <input type="hidden" name="business" value={id} />
          <FinanceProfileFields
            key={business.data.finance_profile_at ?? 'bawaan'}
            legalForm={legalForm}
            pkp={business.data.pkp === true}
            serviceTreatment={isServiceTreatment(business.data.service_charge_treatment) ? business.data.service_charge_treatment : 'payable'}
            cash={rows}
            channels={channels.data.map(c => ({
              value: c.id as string,
              name: c.name as string,
              logo: c.logo as string | null,
              checked: activeChannel.has(c.id as string),
              inOutlet: inOutlet.has(c.id as string),
            }))}
          />
        </ActionForm>
      </section>
    </div>
  )
}
