import type { requireUser } from '@/lib/supabase/server'

type Client = Awaited<ReturnType<typeof requireUser>>['supabase']

export interface ItemChoice {
  id: string
  label: string
  /** Satuan stok dulu, lalu satuan beli. */
  uoms: { value: string; label: string }[]
  defaultUom: string
}

/** Item Master yang aktif di outlet itu, dengan satuan yang boleh dipakai. */
export async function itemChoices(supabase: Client, business: string, outlet: string): Promise<ItemChoice[]> {
  const [items, uoms, purchase, off] = await Promise.all([
    supabase.from('items').select('id, code, name, stock_uom_id, default_purchase_uom_id').eq('business_id', business).eq('active', true).order('name'),
    supabase.from('uoms').select('id, name').eq('business_id', business),
    supabase.from('item_purchase_uoms').select('item_id, uom_id').eq('business_id', business),
    supabase.from('item_outlets').select('item_id').eq('outlet_id', outlet).eq('active', false),
  ])
  if (items.error || uoms.error || purchase.error || off.error) throw new Error('Data tidak bisa dimuat')
  const uomName = new Map(uoms.data.map(u => [u.id, u.name]))
  const hidden = new Set(off.data.map(o => o.item_id))
  return items.data
    .filter(i => !hidden.has(i.id))
    .map(i => {
      const buy = [...new Set(purchase.data.filter(p => p.item_id === i.id).map(p => p.uom_id))].filter(u => u !== i.stock_uom_id)
      return {
        id: i.id,
        label: `${i.name} (${i.code})`,
        uoms: [i.stock_uom_id, ...buy].map(u => ({ value: u, label: uomName.get(u) ?? '?' })),
        defaultUom: i.default_purchase_uom_id ?? i.stock_uom_id,
      }
    })
}

/** Nama anggota untuk "dibuat oleh"; yang tidak terbaca ditampilkan sebagai strip. */
export async function memberNames(supabase: Client, ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((v): v is string => !!v))]
  if (wanted.length === 0) return new Map()
  const { data } = await supabase.from('profiles').select('user_id, full_name').in('user_id', wanted)
  return new Map((data ?? []).map(p => [p.user_id, p.full_name]))
}

/** PO beserta nama vendor, outlet, item, dan satuan; null bila tidak ada atau tidak boleh dibaca. */
export async function loadOrder(supabase: Client, business: string, order: string) {
  const po = await supabase
    .from('purchase_orders')
    .select('id, number, outlet_id, vendor_id, status, need_date, note, total, reason, created_by, approved_by, created_at, sent_at, prices_include_tax, closed_at, closed_reason')
    .eq('business_id', business)
    .eq('id', order)
    .maybeSingle()
  if (!po.data) return null
  const [lines, vendor, outlet, company] = await Promise.all([
    supabase.from('purchase_order_lines').select('id, item_id, uom_id, qty, price').eq('order_id', po.data.id).order('position'),
    supabase.from('vendors').select('name, contact_name, whatsapp').eq('id', po.data.vendor_id).maybeSingle(),
    supabase.from('outlets').select('name, timezone').eq('id', po.data.outlet_id).maybeSingle(),
    supabase.from('businesses').select('name').eq('id', business).maybeSingle(),
  ])
  if (lines.error || !vendor.data || !outlet.data || !company.data) throw new Error('Data tidak bisa dimuat')
  const [items, uoms] = await Promise.all([
    supabase.from('items').select('id, name').in('id', lines.data.map(l => l.item_id)),
    supabase.from('uoms').select('id, name').eq('business_id', business),
  ])
  if (items.error || uoms.error) throw new Error('Data tidak bisa dimuat')
  const itemName = new Map(items.data.map(i => [i.id, i.name]))
  const uomName = new Map(uoms.data.map(u => [u.id, u.name]))
  return {
    ...po.data,
    vendor: vendor.data,
    outlet: outlet.data.name as string,
    timezone: outlet.data.timezone as string,
    business: company.data.name as string,
    lines: lines.data.map(l => ({
      id: l.id as string,
      name: (itemName.get(l.item_id) ?? '?') as string,
      uom: (uomName.get(l.uom_id) ?? '?') as string,
      qty: Number(l.qty),
      price: Number(l.price),
    })),
  }
}
