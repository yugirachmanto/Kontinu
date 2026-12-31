import type { requireUser } from '@/lib/supabase/server'

type Client = Awaited<ReturnType<typeof requireUser>>['supabase']

export interface ReceivableOrder {
  id: string
  number: string
  vendor_id: string
  vendor: string
  lines: { order_line_id: string; item_id: string; uom_id: string; name: string; uom: string; ordered: number; received: number }[]
}

/** PO yang masih bisa diterima di outlet itu, tanpa harga. */
export async function loadReceivable(supabase: Client, outlet: string): Promise<ReceivableOrder[]> {
  const { data, error } = await supabase.rpc('receivable_orders', { target_outlet: outlet })
  if (error) throw new Error('Data tidak bisa dimuat')
  return data as ReceivableOrder[]
}
