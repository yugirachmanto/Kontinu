import { ActionForm } from '@/components/action-form'
import { Select } from '@/components/select'
import { defaultMethodRole } from '@/lib/coa'
import { paymentKindName, sortMethods, type PaymentKind } from '@/lib/payment-methods'
import { accountColumns, coaAccess, type Account } from '../access'
import { saveMethodAccounts } from '../actions'

export default async function CoaMethodsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, editable } = await coaAccess(id)
  const [methods, mapped, accounts, roles] = await Promise.all([
    supabase.from('payment_methods').select('id, name, kind').eq('business_id', id),
    supabase.from('payment_method_accounts').select('method_id, account_id').eq('business_id', id),
    supabase.from('coa_accounts').select(accountColumns).eq('business_id', id).order('code'),
    supabase.from('coa_roles').select('role, account_id').eq('business_id', id),
  ])
  if (methods.error || mapped.error || accounts.error || roles.error) throw new Error('Data tidak bisa dimuat')

  const all = accounts.data as Account[]
  const byId = new Map(all.map(a => [a.id, a]))
  const roleAccount = new Map(roles.data.map(r => [r.role as string, byId.get(r.account_id as string)]))
  const own = new Map(mapped.data.map(m => [m.method_id as string, m.account_id as string]))
  // Sama dengan aturan database: hanya kas, bank, e-wallet (1.1) dan piutang (1.2), bukan akun pengurang.
  const assets = all.filter(
    a => a.active && !a.is_header && !a.is_contra && a.account_type === 'asset' && (a.code.startsWith('1.1.') || a.code.startsWith('1.2.')),
  )
  const label = (a?: Account) => (a ? `${a.code} ${a.name}` : 'Belum ada akun')

  const grid = (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {sortMethods(methods.data as { id: string; name: string; kind: PaymentKind }[]).map(method => {
              const fallback = roleAccount.get(defaultMethodRole[method.kind] ?? 'ar_other')
              const mine = own.get(method.id) ?? ''
              return editable ? (
                <div key={method.id}>
                  <input type="hidden" name={`was:${method.id}`} value={mine} />
                  <Select
                    label={`${method.name} (${paymentKindName[method.kind]})`}
                    name={`method:${method.id}`}
                    defaultValue={mine}
                    options={[
                      { value: '', label: `Bawaan: ${label(fallback)}` },
                      ...assets.map(a => ({ value: a.id, label: `${a.code} ${a.name}` })),
                    ]}
                  />
                </div>
              ) : (
                <div key={method.id}>
                  <span className="block">{method.name}</span>
                  <span className="small text-ink-muted">{label(mine ? byId.get(mine) : fallback)}</span>
                </div>
              )
            })}
          </div>
  )

  return (
    <div className="space-y-4">
      <p className="small text-ink-muted">
        Ke akun mana uang dari tiap metode bayar dicatat. Tanpa pengaturan, Tunai ke kas laci, Transfer Bank ke rekening bank utama, QRIS
        dan kartu ke piutang QRIS dan EDC sampai dana cair, dan Lewat Kanal ke piutang kanal online.
      </p>
      <section className="card">
        {editable ? (
          <ActionForm action={saveMethodAccounts} submit="Simpan Akun Metode Bayar">
            <input type="hidden" name="business" value={id} />
            {grid}
          </ActionForm>
        ) : (
          grid
        )}
      </section>
    </div>
  )
}
