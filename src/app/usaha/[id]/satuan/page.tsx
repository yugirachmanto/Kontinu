import { Pencil, Plus } from 'lucide-react'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { CancelLink, Drawer } from '@/components/overlay'
import { PageTitle } from '@/components/page-title'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'
import { addUom, updateUom } from './actions'

type Search = { panel?: string; satuan?: string }

/** Satuan Item Master (tahap I1): satuan stok dan satuan beli memakai daftar yang sama. */
export default async function UomsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const { id } = await params
  const search = await searchParams
  const { supabase } = await requireUser()
  const { canEdit } = await requireInventory(supabase, id)
  const [uoms, stock, purchase] = await Promise.all([
    supabase.from('uoms').select('id, name, active').eq('business_id', id).order('active', { ascending: false }).order('position').order('name'),
    supabase.from('items').select('stock_uom_id').eq('business_id', id).eq('active', true),
    supabase.from('item_purchase_uoms').select('uom_id, item_id').eq('business_id', id),
  ])
  if (uoms.error || stock.error || purchase.error) throw new Error('Data tidak bisa dimuat')

  const base = `/usaha/${id}/satuan`
  const stockCount = new Map<string, number>()
  for (const r of stock.data) stockCount.set(r.stock_uom_id, (stockCount.get(r.stock_uom_id) ?? 0) + 1)
  const purchaseItems = new Map<string, Set<string>>()
  for (const r of purchase.data) purchaseItems.set(r.uom_id, (purchaseItems.get(r.uom_id) ?? new Set()).add(r.item_id))
  const editing = canEdit ? uoms.data.find(u => u.id === search.satuan) : undefined
  const hidden = <input type="hidden" name="business" value={id} />

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex-1">
          <PageTitle title="Satuan">
            Satuan untuk stok dan pembelian item, misalnya gram, pcs, atau sak. Isi kemasan (misalnya 1 sak = 5.000 gram) diatur per item.
          </PageTitle>
        </div>
        {canEdit && (
          <Link href={`${base}?panel=tambah`} scroll={false} className="btn btn-primary">
            <Plus className="size-4" />
            Tambah Satuan
          </Link>
        )}
      </div>

      {!canEdit && (
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Anda hanya bisa melihat. Izin Kelola Item Master diberikan pemilik usaha.
        </p>
      )}

      <div className="rounded-md border border-line bg-surface-200">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Satuan</th>
              <th scope="col" className="text-right">
                Satuan Stok
              </th>
              <th scope="col" className="text-right">
                Satuan Beli
              </th>
              <th scope="col" className="w-px">
                <span className="sr-only">Aksi</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {uoms.data.map(uom => (
              <tr key={uom.id} className={uom.active ? '' : 'text-ink-muted'}>
                <td className="font-semibold">
                  {uom.name}
                  {!uom.active && <span className="tag ml-2">Nonaktif</span>}
                </td>
                <td className="text-right font-mono">{stockCount.get(uom.id) ?? 0} item</td>
                <td className="text-right font-mono">{purchaseItems.get(uom.id)?.size ?? 0} item</td>
                <td className="text-right">
                  {canEdit && (
                    <Link
                      href={`${base}?satuan=${uom.id}`}
                      scroll={false}
                      className="btn btn-ghost btn-icon tip tip-left"
                      aria-label={`Ubah satuan ${uom.name}`}
                      data-tip="Ubah Satuan"
                    >
                      <Pencil className="size-4" />
                    </Link>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {canEdit && search.panel === 'tambah' && (
        <Drawer title="Tambah Satuan" closeHref={base}>
          <ActionForm action={addUom} submit="Tambah Satuan" extra={<CancelLink href={base} />}>
            {hidden}
            <label className="block">
              Nama Satuan
              <input className="field uppercase" name="name" maxLength={20} autoFocus required placeholder="Misalnya SAK" />
              <span className="hint">Tulis seperti di nota pembelian. Satuan juga bisa ditambah langsung dari form item.</span>
            </label>
          </ActionForm>
        </Drawer>
      )}

      {editing && (
        <Drawer title={`Ubah ${editing.name}`} closeHref={base}>
          <ActionForm action={updateUom} submit="Simpan Perubahan" extra={<CancelLink href={base} />}>
            {hidden}
            <input type="hidden" name="uom" value={editing.id} />
            <label className="block">
              Nama Satuan
              <input className="field uppercase" name="name" defaultValue={editing.name} maxLength={20} autoFocus required />
              <span className="hint">Nama baru langsung dipakai di semua item yang memakai satuan ini.</span>
            </label>
            <label className="flex cursor-pointer items-center gap-3">
              <input type="checkbox" name="active" defaultChecked={editing.active} className="check" />
              Aktif
            </label>
            <p className="small text-ink-muted">
              Satuan nonaktif tidak bisa dipilih untuk item atau satuan beli baru, tetapi tetap ada di riwayat. Satuan yang masih jadi satuan stok
              item aktif tidak bisa dinonaktifkan.
            </p>
          </ActionForm>
        </Drawer>
      )}
    </div>
  )
}
