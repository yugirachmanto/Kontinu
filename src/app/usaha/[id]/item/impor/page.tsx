import { redirect } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'
import { ItemTabs } from '../item-tabs'
import { ImportItems } from './import-items'

/** Impor Item Master dari Excel (tahap I1): unggah, petakan, periksa, lalu simpan sekaligus. */
export default async function ImportItemsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase } = await requireUser()
  const { canEdit } = await requireInventory(supabase, id)
  if (!canEdit) redirect(`/usaha/${id}/item`)
  const [uoms, categories, items, purchase] = await Promise.all([
    supabase.from('uoms').select('id, name').eq('business_id', id).eq('active', true).order('position').order('name'),
    supabase.from('item_categories').select('id, name, parent_id').eq('business_id', id).eq('active', true).order('position').order('name'),
    supabase.from('items').select('id, code, stock_uom_id').eq('business_id', id),
    supabase.from('item_purchase_uoms').select('item_id').eq('business_id', id),
  ])
  if (uoms.error || categories.error || items.error || purchase.error) throw new Error('Data tidak bisa dimuat')
  const withPurchase = new Set(purchase.data.map(p => p.item_id))

  return (
    <div className="space-y-6">
      <PageTitle title="Item Master">
        Unggah berkas Excel dari templat Kontinu. Isinya diperiksa dulu dan baru disimpan setelah Anda menyetujui; semua tersimpan sekaligus atau
        tidak sama sekali.
      </PageTitle>
      <ItemTabs business={id} canEdit={canEdit} />
      <ImportItems
        business={id}
        uoms={uoms.data}
        categories={categories.data}
        existing={items.data.map(i => ({ id: i.id, code: i.code, stock_uom_id: i.stock_uom_id, has_purchase: withPurchase.has(i.id) }))}
      />
    </div>
  )
}
