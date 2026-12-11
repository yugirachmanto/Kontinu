'use server'

import { revalidatePath } from 'next/cache'
import { failure, text, type FormState } from '@/lib/form'
import { isCashRoundingStep, isServiceTreatment, isTaxType, parseRate } from '@/lib/charges'
import { parsePrice } from '@/lib/menu'
import { requireUser } from '@/lib/supabase/server'

const noAccess: FormState = {
  ok: false,
  message: 'Tidak tersimpan. Anda tidak punya izin atur pajak & service di outlet ini, atau langganan POS tidak aktif.',
}

const on = (data: FormData, name: string) => data.get(name) === 'on'

/** Tarif wajib diisi (lebih dari 0) bila diaktifkan; bila dimatikan, tarif lama boleh tetap tersimpan. */
function readRate(data: FormData, name: string, enabled: boolean, label: string): number | FormState {
  const rate = parseRate(text(data, name))
  if (rate === undefined) return { ok: false, message: `Tarif ${label} harus angka 0 sampai 100, paling banyak dua angka di belakang koma.` }
  if (enabled && !rate) return { ok: false, message: `Isi tarif ${label}, atau matikan ${label}.` }
  return rate ?? 0
}

export async function saveCharges(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const outlet = text(data, 'outlet')

  const taxEnabled = on(data, 'tax_enabled')
  const serviceEnabled = on(data, 'service_enabled')
  const tax = readRate(data, 'tax_rate', taxEnabled, 'pajak')
  if (typeof tax !== 'number') return tax
  const service = readRate(data, 'service_rate', serviceEnabled, 'service')
  if (typeof service !== 'number') return service
  const step = Number(text(data, 'cash_rounding_step'))
  if (!isCashRoundingStep(step)) return { ok: false, message: 'Pilih pembulatan tunai.' }
  const openingCash = parsePrice(text(data, 'opening_cash')) ?? 0
  if (openingCash === undefined || openingCash > 100_000_000) {
    return { ok: false, message: 'Modal awal bawaan harus angka rupiah, paling banyak Rp100.000.000.' }
  }

  // Radio jenis pajak tersembunyi saat pajak dimatikan; nilainya tetap terkirim.
  const taxType = text(data, 'tax_type') || 'pb1'
  if (!isTaxType(taxType)) return { ok: false, message: 'Pilih jenis pajak, PB1 atau PPN.' }
  const treatment = text(data, 'service_treatment')
  if (treatment && !isServiceTreatment(treatment)) return { ok: false, message: 'Pilih pencatatan service.' }

  const discountFree = parseRate(text(data, 'discount_free_rate'))
  if (discountFree === undefined) return { ok: false, message: 'Batas diskon harus angka 0 sampai 100, paling banyak dua angka di belakang koma.' }

  const { data: changed, error } = await supabase
    .from('charge_settings')
    .update({
      tax_enabled: taxEnabled,
      tax_bps: tax,
      tax_included: on(data, 'tax_included'),
      tax_type: taxType,
      service_enabled: serviceEnabled,
      service_bps: service,
      service_included: on(data, 'service_included'),
      service_taxable: on(data, 'service_taxable'),
      cash_rounding_step: step,
      opening_cash: openingCash,
      discount_free_bps: discountFree ?? 0,
    })
    .eq('business_id', business)
    .eq('outlet_id', outlet)
    .select('outlet_id')
  if (error) return failure(error)
  if (!changed.length) return noAccess

  // Pencatatan service berlaku untuk seluruh usaha; diubah lewat fungsi database yang memeriksa izin.
  if (treatment) {
    const result = await supabase.rpc('set_service_charge_treatment', { target_business: business, treatment })
    if (result.error) return failure(result.error)
  }

  revalidatePath(`/usaha/${business}/outlet/${outlet}/pajak`)
  return { ok: true, message: 'Tersimpan. Berlaku untuk pesanan baru di outlet ini.' }
}
