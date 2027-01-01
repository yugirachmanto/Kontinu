'use server'

import { revalidatePath } from 'next/cache'
import { failure, text, type FormState } from '@/lib/form'
import { asPaper } from '@/lib/printing/escpos'
import { isLanIp } from '@/lib/printing/lan'
import { requireUser } from '@/lib/supabase/server'

/** Simpan alamat dan lebar kertas printer struk dan tiap stall. Izin dan mode outlet ditegakkan database. */
export async function savePrinters(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const receipt = text(data, 'receipt')
  const stations: Record<string, string> = {}
  const papers: Record<string, number> = {}
  for (const id of data.getAll('station').map(String)) {
    stations[id] = text(data, `ip:${id}`)
    papers[id] = asPaper(text(data, `paper:${id}`))
  }
  const wrong = [receipt, ...Object.values(stations)].find(ip => ip && !isLanIp(ip))
  if (wrong) return { ok: false, message: `"${wrong}" bukan alamat IP jaringan lokal. Contoh: 192.168.1.50.` }
  const { error } = await supabase.rpc('set_outlet_printers', {
    target_outlet: text(data, 'outlet'),
    receipt_ip: receipt,
    station_ips: stations,
    receipt_paper: asPaper(text(data, 'paper')),
    station_papers: papers,
  })
  if (error) return failure(error)
  revalidatePath(`/usaha/${text(data, 'business')}/outlet/${text(data, 'outlet')}/printer`)
  return { ok: true, message: 'Printer tersimpan.' }
}
