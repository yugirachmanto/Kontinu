import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { requireAnyPermission } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'
import { savePrinters } from './actions'
import { TestPrint } from './test-print'

/** Printer LAN outlet (Tahap K2), hanya Mode Lengkap. Dipakai aplikasi Android di tablet kasir. */
export default async function PrinterPage({ params }: { params: Promise<{ id: string; outletId: string }> }) {
  const { id, outletId } = await params
  const { supabase } = await requireUser()
  await requireAnyPermission(supabase, id, ['manage_devices'], `/usaha/${id}/outlet/${outletId}`)
  const [outlet, stations] = await Promise.all([
    supabase.from('outlets').select('pos_mode, receipt_printer_ip').eq('business_id', id).eq('id', outletId).maybeSingle(),
    supabase.from('stations').select('id, name, printer_ip').eq('outlet_id', outletId).eq('active', true).order('position').order('name'),
  ])
  if (outlet.error || stations.error) throw new Error('Data tidak bisa dimuat')
  if (!outlet.data || outlet.data.pos_mode !== 'full') notFound()

  const receipt = (outlet.data.receipt_printer_ip as string | null) ?? ''
  const list = stations.data as { id: string; name: string; printer_ip: string | null }[]
  const saved = [
    ...(receipt ? [{ name: 'Struk', ip: receipt }] : []),
    ...list.flatMap(s => (s.printer_ip ? [{ name: s.name, ip: s.printer_ip }] : [])),
  ]
  const field = (name: string, label: string, value: string) => (
    <label key={name} className="block">
      {label}
      <input className="field font-mono" name={name} defaultValue={value} inputMode="decimal" placeholder="192.168.1.50" autoComplete="off" />
    </label>
  )

  return (
    <div className="space-y-6">
      <p className="small text-ink-muted">
        Alamat IP printer di jaringan WiFi outlet. Aplikasi Kontinu Kasir di tablet mengirim struk dan tiket dapur langsung ke sana.
        Kosongkan untuk tetap mencetak lewat RawBT.
      </p>
      <section aria-labelledby="alamat-printer" className="card space-y-4">
        <h2 id="alamat-printer" className="heading">
          Alamat Printer
        </h2>
        <ActionForm action={savePrinters} submit="Simpan Printer">
          <input type="hidden" name="business" value={id} />
          <input type="hidden" name="outlet" value={outletId} />
          <div className="grid gap-4 sm:grid-cols-2">
            {field('receipt', 'Printer Struk', receipt)}
            {list.map(s => (
              <div key={s.id}>
                <input type="hidden" name="station" value={s.id} />
                {field(`ip:${s.id}`, `Printer ${s.name}`, s.printer_ip ?? '')}
              </div>
            ))}
          </div>
        </ActionForm>
        <TestPrint printers={saved} />
      </section>
    </div>
  )
}
