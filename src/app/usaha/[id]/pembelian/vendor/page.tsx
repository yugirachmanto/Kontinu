import { Pencil, Plus } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { CancelLink, Drawer } from '@/components/overlay'
import { PageTitle } from '@/components/page-title'
import { paymentMethodLabel, type VendorPayment } from '@/lib/purchasing'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'
import { saveVendor } from '../actions'
import { VendorFields } from './vendor-fields'

type Search = { panel?: string; vendor?: string }

/** Vendor (tahap P1). Perlu izin Kelola Purchasing untuk mengubah. */
export default async function VendorsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const { id } = await params
  const search = await searchParams
  const { supabase } = await requireUser()
  await requireInventory(supabase, id)
  const [can, vendors] = await Promise.all([
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_purchasing' }),
    supabase
      .from('vendors')
      .select('id, name, contact_name, whatsapp, payment_method, term_days, bank_name, bank_account, bank_holder, note, active')
      .eq('business_id', id)
      .order('active', { ascending: false })
      .order('name'),
  ])
  if (can.data !== true) notFound()
  if (vendors.error) throw new Error('Data tidak bisa dimuat')
  const base = `/usaha/${id}/pembelian/vendor`
  const editing = vendors.data.find(v => v.id === search.vendor)
  const hidden = <input type="hidden" name="business" value={id} />
  const pay = (v: { payment_method: string; term_days: number | null }) =>
    [paymentMethodLabel[v.payment_method as VendorPayment], v.term_days && `Tempo ${v.term_days} hari`].filter(Boolean).join(' · ')

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex-1">
          <PageTitle title="Vendor">Pemasok barang. Nomor WhatsApp dipakai untuk mengirim Purchase Order.</PageTitle>
        </div>
        <Link href={`${base}?panel=tambah`} scroll={false} className="btn btn-primary">
          <Plus className="size-4" />
          Tambah Vendor
        </Link>
      </div>

      {vendors.data.length === 0 ? (
        <p className="small text-ink-muted">Belum ada vendor.</p>
      ) : (
        <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
          {vendors.data.map(v => (
            <li key={v.id} className="flex items-center gap-3 px-4 py-3">
              <div className={`min-w-0 flex-1 ${v.active ? '' : 'text-ink-muted'}`}>
                <p className="font-semibold">
                  {v.name}
                  {!v.active && <span className="tag ml-2">Nonaktif</span>}
                </p>
                <p className="small text-ink-muted">{[v.contact_name, v.whatsapp && `+${v.whatsapp}`, pay(v)].filter(Boolean).join(' · ')}</p>
                {v.bank_account && (
                  <p className="small text-ink-muted">
                    {v.bank_name} <span className="font-mono">{v.bank_account}</span> a.n. {v.bank_holder}
                  </p>
                )}
              </div>
              <Link
                href={`${base}?vendor=${v.id}`}
                scroll={false}
                className="btn btn-ghost btn-icon tip tip-left"
                aria-label={`Ubah vendor ${v.name}`}
                data-tip="Ubah Vendor"
              >
                <Pencil className="size-4" />
              </Link>
            </li>
          ))}
        </ul>
      )}

      {search.panel === 'tambah' && (
        <Drawer title="Tambah Vendor" closeHref={base}>
          <ActionForm action={saveVendor} submit="Tambah Vendor" extra={<CancelLink href={base} />}>
            {hidden}
            <VendorFields />
          </ActionForm>
        </Drawer>
      )}

      {editing && (
        <Drawer title={`Ubah ${editing.name}`} closeHref={base}>
          <ActionForm action={saveVendor} submit="Simpan Perubahan" extra={<CancelLink href={base} />}>
            {hidden}
            <input type="hidden" name="vendor" value={editing.id} />
            <VendorFields vendor={editing} />
            <label className="flex cursor-pointer items-center gap-3">
              <input type="checkbox" name="active" defaultChecked={editing.active} className="check" />
              Aktif
            </label>
          </ActionForm>
        </Drawer>
      )}
    </div>
  )
}
