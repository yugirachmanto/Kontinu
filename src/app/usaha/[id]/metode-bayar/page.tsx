import { Pencil, Plus, Trash2 } from 'lucide-react'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { CancelLink, Confirm, Drawer } from '@/components/overlay'
import { PageTitle } from '@/components/page-title'
import { Select } from '@/components/select'
import { identityModes, type IdentityMode } from '@/lib/customer'
import { addableKinds, formatMdr, hasMdr, isSystemKind, paymentKindHint, paymentKindName, sortMethods, type PaymentKind } from '@/lib/payment-methods'
import { requireAnyPermission } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'
import { addMethod, deleteMethod, setIdentityMode, updateMethod } from './actions'

type Search = { panel?: string; metode?: string; hapus?: string }

interface Method {
  id: string
  name: string
  kind: PaymentKind
}

export default async function PaymentMethodsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Search>
}) {
  const { id } = await params
  const search = await searchParams
  const { supabase } = await requireUser()
  await requireAnyPermission(supabase, id, ['manage_charges'])
  const [methods, links, outlets, cashRows, canEdit, mdrRows, identity] = await Promise.all([
    supabase.from('payment_methods').select('id, name, kind').eq('business_id', id),
    supabase.from('outlet_payment_methods').select('outlet_id, method_id').eq('business_id', id),
    supabase.from('outlets').select('id, code, name, active').eq('business_id', id).order('code'),
    supabase.from('charge_settings').select('outlet_id, cash_enabled').eq('business_id', id),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_charges' }),
    // Terpisah: bila kolomnya belum ada di database, halaman tetap tampil tanpa MDR dan aturan identitas.
    supabase.from('payment_methods').select('id, mdr_estimate_pct').eq('business_id', id),
    supabase.from('businesses').select('customer_identity_mode').eq('id', id).maybeSingle(),
  ])
  if (methods.error || links.error || outlets.error || cashRows.error) throw new Error('Data tidak bisa dimuat')

  // Hanya untuk tampilan; database yang menolak bila tidak berizin.
  const editable = canEdit.data === true
  const base = `/usaha/${id}/metode-bayar`
  const all = sortMethods(methods.data as Method[])
  const code = new Map(outlets.data.map(o => [o.id, o.code]))
  const cashOutlets = cashRows.data.filter(r => r.cash_enabled !== false).map(r => r.outlet_id as string)
  const activeIn = (methodId: string) =>
    all.find(m => m.id === methodId)?.kind === 'cash'
      ? cashOutlets
      : links.data.filter(l => l.method_id === methodId).map(l => l.outlet_id as string)
  const hidden = <input type="hidden" name="business" value={id} />
  const mdrOn = !mdrRows.error
  const mdrOf = new Map((mdrRows.data ?? []).map(r => [r.id as string, Number(r.mdr_estimate_pct)]))
  const identityMode = identity.error ? null : ((identity.data?.customer_identity_mode as IdentityMode | undefined) ?? 'off')

  const editing = editable ? all.find(m => m.id === search.metode) : undefined
  const deleting = editable ? all.find(m => m.id === search.hapus && !isSystemKind(m.kind)) : undefined

  const outletList = (m?: Method) => {
    const on = m ? activeIn(m.id) : outlets.data.map(o => o.id)
    return (
      <fieldset>
        <legend className="mb-2">Aktif di Outlet</legend>
        <ul className="divide-y divide-line rounded-md border border-line">
          {outlets.data.map(outlet => (
            <li key={outlet.id}>
              <input type="hidden" name="shown" value={outlet.id} />
              <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-surface-100">
                <input type="checkbox" name="outlet" value={outlet.id} defaultChecked={on.includes(outlet.id)} className="check" />
                <span className="w-14 font-mono">{outlet.code}</span>
                <span className="flex-1">{outlet.name}</span>
                {!outlet.active && <span className="tag">Nonaktif</span>}
              </label>
            </li>
          ))}
        </ul>
        <span className="hint">Kasir di outlet yang dicentang bisa memilih metode ini saat menerima pembayaran.</span>
      </fieldset>
    )
  }

  const nameField = (m?: Method) => (
    <label className="block">
      Nama Metode
      <input className="field" name="name" defaultValue={m?.name} maxLength={40} autoFocus required placeholder={m ? undefined : 'Misalnya QRIS BCA'} />
      <span className="hint">Nama ini yang dilihat kasir dan muncul di laporan.</span>
    </label>
  )

  const mdrField = (m?: Method) => (
    <label className="block">
      MDR Perkiraan <span className="font-normal text-ink-muted">(%)</span>
      <input
        className="field w-32 font-mono"
        name="mdr"
        inputMode="decimal"
        defaultValue={m ? String(mdrOf.get(m.id) ?? 0).replace('.', ',') : '0'}
        maxLength={6}
      />
      <span className="hint">Potongan bank atau penyedia, misalnya 0,7 untuk QRIS. Dipakai untuk Sales Collect sementara sampai angka sebenarnya dicatat.</span>
    </label>
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex-1">
          <PageTitle title="Metode Bayar">Cara pelanggan membayar. Selain tunai, kasir mencatat pembayaran setelah uangnya masuk; Kontinu tidak menagih langsung.</PageTitle>
        </div>
        {editable && (
          <Link href={`${base}?panel=tambah`} scroll={false} className="btn btn-primary">
            <Plus className="size-4" />
            Tambah Metode
          </Link>
        )}
      </div>

      {!editable && (
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Anda hanya bisa melihat. Izin atur pajak &amp; service diberikan pemilik usaha.
        </p>
      )}

      <div className="rounded-md border border-line bg-surface-200">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Metode</th>
              <th scope="col">Jenis</th>
              <th scope="col">Aktif di Outlet</th>
              {mdrOn && (
                <th scope="col" className="text-right">
                  MDR Perkiraan
                </th>
              )}
              <th scope="col" className="w-px">
                <span className="sr-only">Aksi</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {all.map(method => {
              const system = isSystemKind(method.kind)
              // Lewat Kanal selalu ada di semua outlet; Tunai diatur per outlet.
              const everywhere = method.kind === 'channel'
              const on = activeIn(method.id)
              return (
                <tr key={method.id}>
                  <td className="font-semibold">{method.name}</td>
                  <td>
                    {paymentKindName[method.kind]}
                    <span className="small block text-ink-muted">{paymentKindHint[method.kind]}</span>
                  </td>
                  <td>
                    {everywhere ? (
                      <span className="tag">Semua Outlet</span>
                    ) : on.length ? (
                      <span className="flex flex-wrap gap-1">
                        {on.map(o => (
                          <span key={o} className="tag tag-ok font-mono">
                            {code.get(o) ?? '—'}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className="tag">Belum Aktif</span>
                    )}
                  </td>
                  {mdrOn && <td className="text-right font-mono">{hasMdr(method.kind) ? formatMdr(mdrOf.get(method.id) ?? 0) : '—'}</td>}
                  <td className="text-right whitespace-nowrap">
                    {editable && (
                      <>
                        <Link
                          href={`${base}?metode=${method.id}`}
                          scroll={false}
                          className="btn btn-ghost btn-icon tip tip-left"
                          aria-label={`Ubah metode ${method.name}`}
                          data-tip="Ubah Metode"
                        >
                          <Pencil className="size-4" />
                        </Link>
                        {!system && on.length === 0 && (
                          <Link
                            href={`${base}?hapus=${method.id}`}
                            scroll={false}
                            className="btn btn-ghost btn-icon tip tip-left text-error"
                            aria-label={`Hapus metode ${method.name}`}
                            data-tip="Hapus Metode"
                          >
                            <Trash2 className="size-4" />
                          </Link>
                        )}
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
        Tunai dan Lewat Kanal tidak bisa dihapus; namanya boleh diganti. Tunai bisa dinonaktifkan per outlet, Lewat Kanal selalu ada.
        Metode lain bisa dihapus setelah dinonaktifkan di semua outlet.
      </p>

      {identityMode && (
        <section className="space-y-3 rounded-md border border-line bg-surface-200 p-4">
          <div>
            <h2 className="font-semibold">Identitas Pelanggan di Kasir</h2>
            <p className="small text-ink-muted">
              Nama PIC dan nomor HP diisi di layar Bayar. Nomor HP dipakai untuk mengenali pelanggan yang datang lagi; hanya pemilik dan manager yang bisa
              melihatnya.
            </p>
          </div>
          {editable ? (
            <ActionForm action={setIdentityMode} submit="Simpan Aturan">
              {hidden}
              <Select label="Aturan" name="mode" defaultValue={identityMode} options={identityModes.map(m => ({ value: m.value, label: m.label, hint: m.hint }))} />
            </ActionForm>
          ) : (
            <p>{identityModes.find(m => m.value === identityMode)?.label}</p>
          )}
        </section>
      )}

      {editable && search.panel === 'tambah' && (
        <Drawer title="Tambah Metode" closeHref={base}>
          <ActionForm action={addMethod} submit="Tambah Metode" extra={<CancelLink href={base} />}>
            {hidden}
            {nameField()}
            <Select
              label="Jenis"
              name="kind"
              defaultValue="other"
              options={addableKinds.map(k => ({ value: k, label: paymentKindName[k], hint: paymentKindHint[k] }))}
              help="Jenis tidak bisa diubah setelah disimpan. Dipakai untuk mengelompokkan laporan."
            />
            {mdrOn && mdrField()}
            {outletList()}
          </ActionForm>
        </Drawer>
      )}

      {editing && (
        <Drawer title={`Ubah ${editing.name}`} closeHref={base}>
          <ActionForm action={updateMethod} submit="Simpan Perubahan" extra={<CancelLink href={base} />}>
            {hidden}
            <input type="hidden" name="method" value={editing.id} />
            {nameField(editing)}
            <p className="small text-ink-muted">Jenis: {paymentKindName[editing.kind]}</p>
            {mdrOn && hasMdr(editing.kind) && mdrField(editing)}
            {editing.kind === 'channel' ? (
              <p className="small rounded-md border border-line bg-surface-100 px-3 py-2 text-ink-muted">
                {paymentKindHint[editing.kind]}
              </p>
            ) : (
              outletList(editing)
            )}
          </ActionForm>
        </Drawer>
      )}

      {deleting && (
        <Confirm title={`Hapus ${deleting.name}?`} closeHref={base}>
          <p className="text-ink-muted">Metode ini tidak aktif di outlet mana pun, jadi kasir tidak lagi melihatnya.</p>
          <ActionForm action={deleteMethod} submit={`Hapus ${deleting.name}`} variant="danger-solid" extra={<CancelLink href={base} />}>
            {hidden}
            <input type="hidden" name="method" value={deleting.id} />
          </ActionForm>
        </Confirm>
      )}
    </div>
  )
}
