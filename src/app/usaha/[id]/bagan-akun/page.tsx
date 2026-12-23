import { Pencil, Plus } from 'lucide-react'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { CancelLink, Drawer } from '@/components/overlay'
import { accountTypeName, isDetailGroup, roleLabel, type AccountType } from '@/lib/coa'
import { accountColumns, coaAccess, type Account } from './access'
import { addAccount, updateAccount } from './actions'

type Search = { akun?: string; tambah?: string; nonaktif?: string }

const indent = ['', 'pl-4', 'pl-8', 'pl-12']

export default async function CoaPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const { id } = await params
  const search = await searchParams
  const { supabase, editable } = await coaAccess(id)
  const [accounts, roles, business] = await Promise.all([
    supabase.from('coa_accounts').select(accountColumns).eq('business_id', id).order('code'),
    supabase.from('coa_roles').select('role, account_id').eq('business_id', id),
    supabase.from('businesses').select('finance_profile_at, coa_layout').eq('id', id).maybeSingle(),
  ])
  if (accounts.error || roles.error) throw new Error('Data tidak bisa dimuat')

  const all = accounts.data as Account[]
  const showInactive = search.nonaktif === '1'
  const base = `/usaha/${id}/bagan-akun`
  const here = showInactive ? `${base}?nonaktif=1` : base
  const rolesOf = new Map<string, string[]>()
  for (const r of roles.data) rolesOf.set(r.account_id, [...(rolesOf.get(r.account_id) ?? []), r.role])
  const shown = all.filter(a => showInactive || a.active)
  const inactiveCount = all.length - all.filter(a => a.active).length
  const editing = editable ? all.find(a => a.id === search.akun) : undefined
  const compact = business.data?.coa_layout === 'compact'
  // Usaha lama: akun baru hanya di kelompok rinci. Usaha baru: di akun mana saja sampai level 3; akun rinci
  // yang mendapat anak pertama menjadi judul.
  const canAddUnder = (a: Account) =>
    a.active && (compact ? a.level < 4 && !a.cash_kind && !a.sales_channel_id : a.is_header && isDetailGroup(a.code))
  const parent = editable ? all.find(a => a.id === search.tambah && canAddUnder(a)) : undefined
  const hidden = <input type="hidden" name="business" value={id} />
  const nameField = (value?: string) => (
    <label className="block">
      Nama Akun
      <input className="field" name="name" defaultValue={value} maxLength={80} autoFocus required />
    </label>
  )

  return (
    <div className="space-y-4">
      {editable && !business.data?.finance_profile_at && (
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Bagan ini masih memakai profil keuangan bawaan.{' '}
          <Link href={`/usaha/${id}/pengaturan-usaha`} className="font-semibold text-brand underline">
            Lengkapi Pengaturan Usaha
          </Link>{' '}
          untuk menyiapkan akun modal, PPN, rekening bank, dan kanal online.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="small text-ink-muted">
          {all.filter(a => a.active && !a.is_header).length} akun aktif. Kode tidak bisa diubah; nama boleh diganti.
        </p>
        {inactiveCount > 0 && (
          <Link href={showInactive ? base : `${base}?nonaktif=1`} scroll={false} className="btn btn-ghost">
            {showInactive ? 'Sembunyikan Nonaktif' : `Tampilkan Nonaktif (${inactiveCount})`}
          </Link>
        )}
      </div>

      <div className="overflow-x-auto rounded-md border border-line bg-surface-200">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col" className="w-32">
                Kode
              </th>
              <th scope="col">Nama</th>
              <th scope="col">Dipakai Untuk</th>
              <th scope="col" className="w-px">
                <span className="sr-only">Aksi</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map(account => {
              const level = account.level - 1
              const tags = rolesOf.get(account.id) ?? []
              return (
                <tr key={account.id} className={account.is_header && level < 2 ? 'bg-surface-100' : undefined}>
                  <td className="font-mono whitespace-nowrap">{account.code}</td>
                  <td className={indent[level]}>
                    <span className={account.is_header ? 'font-semibold' : undefined}>{account.name}</span>
                    {level === 0 && <span className="small ml-2 text-ink-muted">{accountTypeName[account.account_type as AccountType]}</span>}
                    {account.is_contra && <span className="tag ml-2">Kontra</span>}
                    {!account.active && <span className="tag ml-2">Nonaktif</span>}
                  </td>
                  <td>
                    <span className="flex flex-wrap gap-1">
                      {compact && tags.length > 0 && <span className="tag">Dipakai Otomatis</span>}
                      {tags.map(role => (
                        <span key={role} className="tag tag-ok">
                          {roleLabel(role)}
                        </span>
                      ))}
                      {account.cash_kind && <span className="tag">{account.cash_kind === 'bank' ? 'Rekening bank' : 'E-wallet'}</span>}
                      {account.sales_channel_id && <span className="tag">Piutang kanal</span>}
                    </span>
                  </td>
                  <td className="text-right whitespace-nowrap">
                    {editable && (
                      <>
                        {canAddUnder(account) && (
                          <Link
                            href={`${here}${showInactive ? '&' : '?'}tambah=${account.id}`}
                            scroll={false}
                            className="btn btn-ghost btn-icon tip tip-left"
                            aria-label={`Tambah akun di ${account.name}`}
                            data-tip="Tambah Akun"
                          >
                            <Plus className="size-4" />
                          </Link>
                        )}
                        <Link
                          href={`${here}${showInactive ? '&' : '?'}akun=${account.id}`}
                          scroll={false}
                          className="btn btn-ghost btn-icon tip tip-left"
                          aria-label={`Ubah akun ${account.name}`}
                          data-tip="Ubah Akun"
                        >
                          <Pencil className="size-4" />
                        </Link>
                      </>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <p className="small text-ink-muted">
        Akun tidak bisa dihapus, hanya dinonaktifkan, supaya riwayat jurnal tetap utuh. Akun yang punya peran atau dipakai metode bayar bisa
        dinonaktifkan setelah perannya dipindah.
      </p>

      {parent && (
        <Drawer title={`Tambah Akun di ${parent.name}`} closeHref={here}>
          <ActionForm action={addAccount} submit="Tambah Akun" extra={<CancelLink href={here} />}>
            {hidden}
            <input type="hidden" name="parent" value={parent.id} />
            {nameField()}
            {compact ? (
              <p className="small text-ink-muted">
                Akun baru berada satu tingkat di bawah {parent.name}, berjenis {accountTypeName[parent.account_type as AccountType]}; kodenya dibuat
                otomatis.
                {!parent.is_header &&
                  ` Karena ${parent.name} belum punya akun di bawahnya, sistem juga membuat akun "${parent.name} - Umum" dan memindahkan peran dan pemetaan yang menunjuk ke sana.`}
              </p>
            ) : (
              <p className="small text-ink-muted">
                Kode berikutnya di kelompok {parent.code.slice(0, 7)}, berjenis {accountTypeName[parent.account_type as AccountType]}.
              </p>
            )}
          </ActionForm>
        </Drawer>
      )}

      {editing && (
        <Drawer title={`Ubah ${editing.code}`} closeHref={here}>
          <ActionForm action={updateAccount} submit="Simpan Perubahan" extra={<CancelLink href={here} />}>
            {hidden}
            <input type="hidden" name="account" value={editing.id} />
            {nameField(editing.name)}
            <label className="flex cursor-pointer items-start gap-3">
              <input type="checkbox" role="switch" name="active" defaultChecked={editing.active} className="switch mt-0.5" />
              <span>
                Aktif
                <span className="hint">Akun nonaktif tidak bisa dipilih untuk jurnal baru. Riwayatnya tetap ada.</span>
              </span>
            </label>
            {(rolesOf.get(editing.id) ?? []).length > 0 && (
              <p className="small text-ink-muted">
                Dipakai untuk: {(rolesOf.get(editing.id) ?? []).map(roleLabel).join(', ')}. Pindahkan perannya di tab Peran Akun sebelum
                menonaktifkan.
              </p>
            )}
          </ActionForm>
        </Drawer>
      )}
    </div>
  )
}
