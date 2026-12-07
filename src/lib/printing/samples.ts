/** Cetakan contoh untuk uji cetak di perangkat kasir. Bentuk struk dan tiket sungguhan dibuat di tahap jual. */

import { newDocument, type PrintDocument } from './escpos'

const time = (at: Date) =>
  new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Jakarta' }).format(at)

export function sampleReceipt(at = new Date()): PrintDocument {
  const d = newDocument()
  d.ops.push(
    { t: 'text', text: 'KONTINU', bold: true, align: 'center' },
    { t: 'text', text: 'Struk Uji Cetak', align: 'center' },
    { t: 'text', text: time(at), align: 'center' },
    { t: 'rule' },
    { t: 'pair', left: 'Nasi Goreng x2', right: '50.000' },
    { t: 'pair', left: 'Es Teh Manis x1', right: '8.000' },
    { t: 'pair', left: 'Menu dengan nama yang sangat panjang x1', right: '125.000' },
    { t: 'rule' },
    { t: 'pair', left: 'Subtotal', right: '183.000' },
    { t: 'pair', left: 'PB1 10%', right: '18.300' },
    { t: 'rule', char: '=' },
    { t: 'pair', left: 'TOTAL', right: 'Rp201.300', bold: true },
    { t: 'pair', left: 'Tunai', right: '202.000' },
    { t: 'pair', left: 'Kembali', right: '700' },
    { t: 'rule' },
    { t: 'qr', data: 'https://kontinu.id/uji', size: 6 },
    { t: 'text', text: 'Terima kasih', align: 'center' },
  )
  return d
}

/** Tiket dapur bernomor, supaya tiket yang hilang atau ganda langsung terlihat di kertas. */
export function sampleKitchenTicket(label: string, at = new Date()): PrintDocument {
  const d = newDocument()
  d.ops.push(
    { t: 'text', text: 'TIKET DAPUR', bold: true, align: 'center' },
    { t: 'text', text: label, bold: true, align: 'center', large: true },
    { t: 'text', text: `Meja A1 - ${time(at)}`, align: 'center' },
    { t: 'rule' },
    { t: 'text', text: '2x Nasi Goreng', bold: true },
    { t: 'text', text: '   - Pedas, tanpa acar' },
    { t: 'text', text: '1x Es Teh Manis', bold: true },
    { t: 'rule' },
  )
  return d
}
