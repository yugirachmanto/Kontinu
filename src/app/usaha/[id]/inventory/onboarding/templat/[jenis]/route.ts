import { bomGuide, bomHeader, priceGuide, priceHeader } from '@/lib/cost-import'
import { todayIn } from '@/lib/dashboard'
import { createClient } from '@/lib/supabase/server'
import { buildXlsx, type Cell } from '@/lib/xlsx'

/** Templat impor Harga Awal dan BoM, sudah berisi item atau menu yang ada. Data dibaca lewat RLS. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string; jenis: string }> }) {
  const { id, jenis } = await params
  const supabase = await createClient()
  const { data: auth } = await supabase.auth.getUser()
  if (!auth.user) return new Response('Masuk dulu', { status: 401 })
  const today = todayIn('Asia/Jakarta')
  const headers = { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Cache-Control': 'no-store' }

  if (jenis === 'harga') {
    const [items, uoms, categories] = await Promise.all([
      supabase.from('items').select('code, name, category_id, stock_uom_id').eq('business_id', id).eq('active', true).order('code'),
      supabase.from('uoms').select('id, name').eq('business_id', id),
      supabase.from('item_categories').select('id, parent_id, cost_treatment').eq('business_id', id),
    ])
    if (items.error || uoms.error || categories.error) return new Response('Item Master tidak bisa dimuat', { status: 403 })
    const uom = new Map(uoms.data.map(u => [u.id, u.name as string]))
    const expensed = new Set(categories.data.filter(c => c.cost_treatment === 'expense').map(c => c.id))
    const rows: Cell[][] = items.data.filter(i => !expensed.has(i.category_id)).map(i => [i.code, i.name, uom.get(i.stock_uom_id) ?? '', null, null])
    const bytes = buildXlsx({ name: 'Harga Awal', title: [...priceGuide], header: [...priceHeader], rows })
    return new Response(bytes, { headers: { ...headers, 'Content-Disposition': `attachment; filename="harga-awal-${today}.xlsx"` } })
  }
  if (jenis === 'bom') {
    const menus = await supabase.from('menu_items').select('name').eq('business_id', id).eq('active', true).order('name')
    if (menus.error) return new Response('Menu tidak bisa dimuat', { status: 403 })
    const rows: Cell[][] = menus.data.map(m => [m.name, null, null, null, null])
    const bytes = buildXlsx({ name: 'BoM', title: [...bomGuide], header: [...bomHeader], rows })
    return new Response(bytes, { headers: { ...headers, 'Content-Disposition': `attachment; filename="bom-${today}.xlsx"` } })
  }
  return new Response('Tidak ditemukan', { status: 404 })
}
