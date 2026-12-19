import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'
import { StockInForm, type StockInItem } from './stock-in-form'

/** Stok Masuk manual (tahap I3b), dipakai sampai Purchasing ada. Perlu izin Kelola Stok. */
export default async function StockInPage({ params }: { params: Promise<{ id: string; outlet: string }> }) {
  const { id, outlet } = await params
  const { supabase } = await requireUser()
  await requireInventory(supabase, id)
  const [info, can, items, uoms, purchase, categories] = await Promise.all([
    supabase.from('outlets').select('id, name').eq('business_id', id).eq('id', outlet).maybeSingle(),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_stock' }),
    supabase.from('items').select('id, code, name, category_id, stock_uom_id').eq('business_id', id).eq('active', true).order('code'),
    supabase.from('uoms').select('id, name').eq('business_id', id),
    supabase.from('item_purchase_uoms').select('item_id, uom_id, valid_from').eq('business_id', id).order('valid_from', { ascending: false }),
    supabase.from('item_categories').select('id, cost_treatment').eq('business_id', id),
  ])
  if (!info.data) notFound()
  const back = (
    <Link href={`/usaha/${id}/stok/${outlet}`} className="small inline-flex items-center gap-1 font-semibold text-brand">
      <ArrowLeft className="size-4" />
      Stok {info.data.name}
    </Link>
  )
  if (can.data !== true) {
    return (
      <div className="space-y-6">
        {back}
        <PageTitle title="Stok Masuk">Anda tidak punya izin Kelola Stok.</PageTitle>
      </div>
    )
  }
  const uomName = new Map((uoms.data ?? []).map(u => [u.id, u.name]))
  const expensed = new Set((categories.data ?? []).filter(c => c.cost_treatment === 'expense').map(c => c.id))
  const list: StockInItem[] = (items.data ?? [])
    .filter(i => !expensed.has(i.category_id))
    .map(i => {
      const buy = [...new Set((purchase.data ?? []).filter(p => p.item_id === i.id).map(p => p.uom_id))].filter(u => u !== i.stock_uom_id)
      return {
        id: i.id,
        label: `${i.code} · ${i.name}`,
        uoms: [{ value: '', label: uomName.get(i.stock_uom_id) ?? 'Satuan Stok' }, ...buy.map(u => ({ value: u, label: uomName.get(u) ?? '?' }))],
      }
    })

  return (
    <div className="space-y-6">
      {back}
      <PageTitle title="Stok Masuk">
        Catat barang yang masuk ke {info.data.name}. Jumlah boleh dalam satuan beli; stok tersimpan dalam satuan stok item.
      </PageTitle>
      <StockInForm business={id} outlet={outlet} items={list} />
    </div>
  )
}
