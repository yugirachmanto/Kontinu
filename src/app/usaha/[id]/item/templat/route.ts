import { todayIn } from '@/lib/dashboard'
import { templateGuide, templateHeader, templateRows } from '@/lib/items'
import { createClient } from '@/lib/supabase/server'
import { buildXlsx } from '@/lib/xlsx'

/**
 * Templat impor Item Master. Berisi item yang sudah ada (bila ada), jadi juga bisa dipakai untuk
 * mengunduh Item Master, mengubahnya di Excel, lalu mengimpornya lagi. Data dibaca lewat RLS.
 */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: auth } = await supabase.auth.getUser()
  if (!auth.user) return new Response('Masuk dulu', { status: 401 })

  const [items, categories, uoms, purchase] = await Promise.all([
    supabase
      .from('items')
      .select('id, code, name, category_id, subcategory_id, stock_uom_id, default_purchase_uom_id, active')
      .eq('business_id', id)
      .order('code'),
    supabase.from('item_categories').select('id, name').eq('business_id', id),
    supabase.from('uoms').select('id, name').eq('business_id', id),
    supabase.from('item_purchase_uoms').select('item_id, uom_id, factor, valid_from').eq('business_id', id).order('valid_from', { ascending: false }),
  ])
  if (items.error || categories.error || uoms.error || purchase.error) return new Response('Item Master tidak bisa dimuat', { status: 403 })

  const today = todayIn('Asia/Jakarta')
  const cat = new Map(categories.data.map(c => [c.id, c.name as string]))
  const uom = new Map(uoms.data.map(u => [u.id, u.name as string]))
  const rows = templateRows(
    items.data.map(item => {
      // Isi yang berlaku hari ini, satu per satuan beli.
      const seen = new Set<string>()
      const current = purchase.data.filter(p => p.item_id === item.id && p.valid_from <= today && !seen.has(p.uom_id) && seen.add(p.uom_id))
      return {
        code: item.code,
        name: item.name,
        category: cat.get(item.category_id) ?? '',
        subcategory: item.subcategory_id ? (cat.get(item.subcategory_id) ?? null) : null,
        stock_uom: uom.get(item.stock_uom_id) ?? '',
        active: item.active,
        purchase: current.map(p => ({
          uom: uom.get(p.uom_id) ?? '',
          factor: Number(p.factor),
          is_default: p.uom_id === item.default_purchase_uom_id,
        })),
      }
    }),
  )
  const bytes = buildXlsx({ name: 'Item Master', title: [...templateGuide], header: [...templateHeader], rows })
  return new Response(bytes, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="item-master-${today}.xlsx"`,
      'Cache-Control': 'no-store',
    },
  })
}
