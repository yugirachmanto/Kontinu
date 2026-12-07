'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { isChannelRoundingStep } from '@/lib/channels'
import { parseRate } from '@/lib/charges'
import { failure, text, type FormState } from '@/lib/form'
import { parsePrice } from '@/lib/menu'
import { requireUser } from '@/lib/supabase/server'

const noAccess: FormState = {
  ok: false,
  message: 'Tidak tersimpan. Anda tidak punya izin ubah menu dan harga, atau langganan POS tidak aktif.',
}

function explain(error: { code?: string; message: string }, duplicate = ''): FormState {
  if (error.code === '23505' && duplicate) return { ok: false, message: duplicate }
  if (error.code === '42501' && /row-level security/.test(error.message)) return noAccess
  return failure(error)
}

function done(data: FormData): never {
  const path = `/usaha/${text(data, 'business')}/menu/kanal`
  revalidatePath(path)
  redirect(path)
}

function readPricing(data: FormData): { markup_bps: number; rounding_step: number } | FormState {
  const markup = parseRate(text(data, 'markup'))
  if (markup === undefined) return { ok: false, message: 'Kenaikan harga harus angka 0 sampai 100, paling banyak dua angka di belakang koma.' }
  const step = Number(text(data, 'rounding'))
  if (!isChannelRoundingStep(step)) return { ok: false, message: 'Pilih pembulatan.' }
  return { markup_bps: markup ?? 0, rounding_step: step }
}

type Client = Awaited<ReturnType<typeof requireUser>>['supabase']

/** Samakan outlet tempat kanal aktif dengan yang dicentang, hanya untuk outlet yang terlihat oleh pengguna. */
async function syncOutlets(supabase: Client, business: string, channel: string, data: FormData): Promise<FormState | null> {
  const shown = data.getAll('shown').map(String)
  const wanted = new Set(data.getAll('outlet').map(String))
  const { data: current, error } = await supabase.from('outlet_sales_channels').select('outlet_id').eq('channel_id', channel)
  if (error) return explain(error)
  const have = new Set(current.map(row => row.outlet_id as string))
  const add = shown.filter(o => wanted.has(o) && !have.has(o))
  const remove = shown.filter(o => !wanted.has(o) && have.has(o))
  if (add.length) {
    const result = await supabase
      .from('outlet_sales_channels')
      .insert(add.map(outlet => ({ business_id: business, outlet_id: outlet, channel_id: channel })))
    if (result.error) return explain(result.error)
  }
  if (remove.length) {
    const result = await supabase.from('outlet_sales_channels').delete().eq('channel_id', channel).in('outlet_id', remove).select('outlet_id')
    if (result.error) return explain(result.error)
    if (result.data.length !== remove.length) return noAccess
  }
  return null
}

export async function addChannel(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama kanal.' }
  const pricing = readPricing(data)
  if ('message' in pricing) return pricing
  const { data: channel, error } = await supabase
    .from('sales_channels')
    .insert({ business_id: business, name, ...pricing })
    .select('id')
    .single()
  if (error) return explain(error, `Kanal "${name}" sudah ada.`)
  const outlets = await syncOutlets(supabase, business, channel.id, data)
  if (outlets) return { ok: false, message: `Kanal tersimpan, tetapi outlet belum diaktifkan. ${outlets.message}` }
  done(data)
}

export async function updateChannel(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const channel = text(data, 'channel')
  const name = text(data, 'name')
  if (!name) return { ok: false, message: 'Isi nama kanal.' }
  const pricing = readPricing(data)
  if ('message' in pricing) return pricing
  const { data: changed, error } = await supabase
    .from('sales_channels')
    .update({ name, ...pricing })
    .eq('business_id', business)
    .eq('id', channel)
    .select('id')
  if (error) return explain(error, `Kanal "${name}" sudah ada.`)
  if (!changed.length) return noAccess
  const outlets = await syncOutlets(supabase, business, channel, data)
  if (outlets) return { ok: false, message: `Kanal tersimpan, tetapi outlet belum berubah. ${outlets.message}` }
  done(data)
}

export async function deleteChannel(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const { data: removed, error } = await supabase
    .from('sales_channels')
    .delete()
    .eq('business_id', text(data, 'business'))
    .eq('id', text(data, 'channel'))
    .select('id')
  if (error) return explain(error)
  if (!removed.length) return noAccess
  done(data)
}

/** Simpan harga khusus semua menu untuk satu kanal. Kosong = ikut hitungan persen. */
export async function saveChannelPrices(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const channel = text(data, 'channel')

  const wanted = new Map<string, number | null>()
  for (const item of data.getAll('item').map(String)) {
    const price = parsePrice(text(data, `price:${item}`))
    if (price === undefined || price === 0) {
      return { ok: false, message: `Harga khusus ${text(data, `name:${item}`)} harus angka rupiah lebih dari nol, atau dikosongkan.` }
    }
    wanted.set(item, price)
  }

  const { data: current, error } = await supabase.from('channel_item_prices').select('menu_item_id, price').eq('channel_id', channel)
  if (error) return explain(error)
  const existing = new Map(current.map(row => [row.menu_item_id as string, row.price as number]))

  const remove = [...wanted].filter(([item, price]) => price === null && existing.has(item)).map(([item]) => item)
  const insert = [...wanted]
    .filter(([item, price]) => price !== null && !existing.has(item))
    .map(([item, price]) => ({ business_id: business, channel_id: channel, menu_item_id: item, price: price! }))
  const update = [...wanted].filter(([item, price]) => price !== null && existing.has(item) && existing.get(item) !== price)

  if (remove.length) {
    const result = await supabase.from('channel_item_prices').delete().eq('channel_id', channel).in('menu_item_id', remove).select('menu_item_id')
    if (result.error) return explain(result.error)
    if (result.data.length !== remove.length) return noAccess
  }
  if (insert.length) {
    const result = await supabase.from('channel_item_prices').insert(insert)
    if (result.error) return explain(result.error)
  }
  for (const [item, price] of update) {
    const result = await supabase
      .from('channel_item_prices')
      .update({ price })
      .eq('channel_id', channel)
      .eq('menu_item_id', item)
      .select('menu_item_id')
    if (result.error) return explain(result.error)
    if (!result.data.length) return noAccess
  }

  revalidatePath(`/usaha/${business}/menu/kanal`, 'layout')
  const count = remove.length + insert.length + update.length
  return { ok: true, message: count ? `Tersimpan. ${count} harga khusus berubah.` : 'Tidak ada perubahan.' }
}
