import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { Select } from '@/components/select'
import { asPaper } from '@/lib/printing/escpos'
import { requireAnyPermission } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'
import { savePrinters } from './actions'
import { TestPrint } from './test-print'

/** Printer outlet: alamat LAN (Tahap K2) dan lebar kertas, hanya Mode Lengkap. */
export default async function PrinterPage({ params }: { params: Promise<{ id: string; outletId: string }> }) {
  const { id, outletId } = await params
  const { supabase } = await requireUser()
  await requireAnyPermission(supabase, id, ['manage_devices'], `/usaha/${id}/outlet/${outletId}`)
  const [outlet, stations] = await Promise.all([
    supabase.from('outlets').select('pos_mode, receipt_printer_ip, receipt_paper_mm').eq('business_id', id).eq('id', outletId).maybeSingle(),
    supabase.from('stations').select('id, name, printer_ip, paper_mm').eq('outlet_id', outletId).eq('active', true).order('position').order('name'),
  ])
  if (outlet.error || stations.error) throw new Error('Data tidak bisa dimuat')
  if (!outlet.data || outlet.data.pos_mode !== 'full') notFound()

  const receipt = (outlet.data.receipt_printer_ip as string | null) ?? ''
  const list = stations.data as { id: string; name: string; printer_ip: string | null; paper_mm: number }[]
  const receiptPaper = asPaper(outlet.data.receipt_paper_mm)
  const saved = [
    ...(receipt ? [{ name: 'Struk', ip: receipt, paper: receiptPaper }] : []),
    ...list.flatMap(s => (s.printer_ip ? [{ name: s.name, ip: s.printer_ip, paper: asPaper(s.paper_mm) }] : [])),
  ]
  const paperField = (name: string, printer: string, value: number) => (
    <Select
      label={`Kertas ${printer}`}
      name={name}
      defaultValue={String(value)}
      options={[
        { value: '58', label: '58 mm' },
        { value: '80', label: '80 mm' },
      ]}
    />
  )
  const field = (name: string, label: string, value: string) => (
    <label key={name} className="block">
      {label}
      <input className="field font-mono" name={name} defaultValue={value} inputMode="decimal" placeholder="192.168.1.50" autoComplete="off" />
    </label>
  )

  return (
    <div className="space-y-6">
      <p className="small text-ink-muted">
        Isi alamat IP printer di jaringan WiFi outlet agar aplikasi Kontinu Kasir mengirim langsung ke sana; kosongkan untuk tetap
        mencetak lewat RawBT. Pilih lebar kertas sesuai printernya.
      </p>
      <section aria-labelledby="alamat-printer" className="card space-y-4">
        <h2 id="alamat-printer" className="heading">
          Alamat dan Kertas
        </h2>
        <ActionForm action={savePrinters} submit="Simpan Printer">
          <input type="hidden" name="business" value={id} />
          <input type="hidden" name="outlet" value={outletId} />
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {field('receipt', 'Printer Struk', receipt)}
              {paperField('paper', 'Struk', receiptPaper)}
            </div>
            {list.map(s => (
              <div key={s.id} className="grid gap-4 sm:grid-cols-2">
                <input type="hidden" name="station" value={s.id} />
                {field(`ip:${s.id}`, `Printer ${s.name}`, s.printer_ip ?? '')}
                {paperField(`paper:${s.id}`, s.name, s.paper_mm)}
              </div>
            ))}
          </div>
        </ActionForm>
        <TestPrint printers={saved} />
      </section>
    </div>
  )
}
