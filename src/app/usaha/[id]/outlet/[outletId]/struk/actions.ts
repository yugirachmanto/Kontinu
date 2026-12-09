'use server'

import { revalidatePath } from 'next/cache'
import { failure, text, type FormState } from '@/lib/form'
import { requireUser } from '@/lib/supabase/server'

const noAccess: FormState = {
  ok: false,
  message: 'Tidak tersimpan. Anda tidak punya izin atur struk di outlet ini, atau langganan POS tidak aktif.',
}

const limits = { address: ['Alamat', 160], phone: ['Telepon', 30], tax_id: ['NPWP', 30], footer: ['Teks penutup', 160] } as const

export async function saveReceipt(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const outlet = text(data, 'outlet')

  const values: Record<string, string | number | null> = {}
  for (const [name, [label, max]] of Object.entries(limits)) {
    // Baris baru dirapikan; spasi di awal dan akhir dibuang.
    const value = String(data.get(name) ?? '').replace(/\r\n?/g, '\n').split('\n').map(l => l.trim()).join('\n').trim()
    if (value.length > max) return { ok: false, message: `${label} paling banyak ${max} karakter.` }
    values[name] = value
  }

  const logo = text(data, 'logo')
  const width = Number(text(data, 'logo_width'))
  const height = Number(text(data, 'logo_height'))
  if (logo) {
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(logo) || !Number.isInteger(width) || !Number.isInteger(height) || width % 8 || width > 384 || height < 1 || height > 240) {
      return { ok: false, message: 'Logo tidak sah. Pilih ulang gambarnya.' }
    }
    Object.assign(values, { logo, logo_width: width, logo_height: height })
  } else {
    Object.assign(values, { logo: null, logo_width: null, logo_height: null })
  }

  const { data: changed, error } = await supabase
    .from('receipt_settings')
    .update(values)
    .eq('business_id', business)
    .eq('outlet_id', outlet)
    .select('outlet_id')
  if (error) return failure(error)
  if (!changed.length) return noAccess

  revalidatePath(`/usaha/${business}/outlet/${outlet}/struk`)
  return { ok: true, message: 'Tersimpan. Tablet kasir memakainya setelah kasir dibuka ulang dan tersambung.' }
}
