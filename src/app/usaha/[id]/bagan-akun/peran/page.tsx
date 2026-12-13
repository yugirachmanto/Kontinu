import { ActionForm } from '@/components/action-form'
import { Select } from '@/components/select'
import { roleGroups, roleLabel } from '@/lib/coa'
import { accountColumns, coaAccess, type Account } from '../access'
import { saveRoles } from '../actions'

export default async function CoaRolesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, editable } = await coaAccess(id)
  const [accounts, roles] = await Promise.all([
    supabase.from('coa_accounts').select(accountColumns).eq('business_id', id).order('code'),
    supabase.from('coa_roles').select('role, account_id').eq('business_id', id),
  ])
  if (accounts.error || roles.error) throw new Error('Data tidak bisa dimuat')

  const all = accounts.data as Account[]
  const byId = new Map(all.map(a => [a.id, a]))
  const current = new Map(roles.data.map(r => [r.role as string, r.account_id as string]))
  const known = new Set(roleGroups.flatMap(g => g.roles))
  const groups = [...roleGroups, { label: 'Lainnya', roles: [...current.keys()].filter(r => !known.has(r)) }]
    .map(g => ({ ...g, roles: g.roles.filter(r => current.has(r)) }))
    .filter(g => g.roles.length > 0)
  // Pilihan: akun aktif yang bukan kelompok, dengan jenis yang sama seperti akun peran sekarang.
  // Akun peran sekarang tetap ditampilkan walau nonaktif (misalnya PPN pada usaha non-PKP), supaya isian tidak kosong.
  const choices = (current: Account) =>
    all
      .filter(a => a.id === current.id || (a.active && !a.is_header && a.account_type === current.account_type))
      .map(a => ({ value: a.id, label: `${a.code} ${a.name}${a.active ? '' : ' (nonaktif)'}` }))

  const sections = groups.map(group => (
          <section key={group.label} className="card space-y-3">
            <h2 className="font-semibold">{group.label}</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {group.roles.map(role => {
                const account = byId.get(current.get(role)!)
                if (!account) return null
                return editable ? (
                  <div key={role}>
                    <input type="hidden" name={`was:${role}`} value={account.id} />
                    <Select label={roleLabel(role)} name={`role:${role}`} defaultValue={account.id} options={choices(account)} />
                  </div>
                ) : (
                  <div key={role}>
                    <span className="block">{roleLabel(role)}</span>
                    <span className="small text-ink-muted">
                      <span className="font-mono">{account.code}</span> {account.name}
                    </span>
                  </div>
                )
              })}
            </div>
          </section>
        ))

  return (
    <div className="space-y-4">
      <p className="small text-ink-muted">
        Jurnal otomatis dari POS dan produk lain mencari akun lewat perannya, bukan lewat kode. Pindahkan peran bila usaha memakai akun
        lain, misalnya kas laci ke akun kas outlet sendiri. Peran hanya bisa dipindah ke akun berjenis sama.
      </p>
      {editable ? (
        <ActionForm action={saveRoles} submit="Simpan Peran Akun">
          <input type="hidden" name="business" value={id} />
          {sections}
        </ActionForm>
      ) : (
        <div className="space-y-4">{sections}</div>
      )}
    </div>
  )
}
