'use server'

import { revalidatePath } from 'next/cache'
import { failure, text, type FormState } from '@/lib/form'
import { orderTypes } from '@/lib/order-types'
import { requireUser } from '@/lib/supabase/server'

const noAccess: FormState = {
  ok: false,
  message: 'Tidak tersimpan. Anda tidak punya izin atur pajak & service di outlet ini, atau langganan POS tidak aktif.',
}

export async function saveOrderTypes(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const outlet = text(data, 'outlet')
  const on = (type: string, field: string) => data.get(`${type}:${field}`) === 'on'

  if (!orderTypes.some(type => on(type, 'enabled'))) {
    return { ok: false, message: 'Minimal satu jenis pesanan harus aktif.' }
  }

  // Satu baris per perintah; yang dinyalakan dulu agar outlet tidak sesaat tanpa jenis aktif.
  const ordered = [...orderTypes].sort((a, b) => Number(on(b, 'enabled')) - Number(on(a, 'enabled')))
  for (const type of ordered) {
    const { data: changed, error } = await supabase
      .from('order_type_settings')
      .update({ enabled: on(type, 'enabled'), queue_number: on(type, 'queue'), service_charge: on(type, 'service') })
      .eq('business_id', business)
      .eq('outlet_id', outlet)
      .eq('order_type', type)
      .select('order_type')
    if (error) return failure(error)
    if (!changed.length) return noAccess
  }

  revalidatePath(`/usaha/${business}/outlet/${outlet}/jenis-pesanan`)
  return { ok: true, message: 'Tersimpan. Berlaku untuk pesanan baru di outlet ini.' }
}
