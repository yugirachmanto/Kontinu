/** Metode bayar: jenis dan namanya untuk tampilan. Aturannya ditegakkan database. */

export const paymentKinds = ['cash', 'qris', 'transfer', 'card', 'other', 'channel'] as const
export type PaymentKind = (typeof paymentKinds)[number]

export const paymentKindName: Record<PaymentKind, string> = {
  cash: 'Tunai',
  qris: 'QRIS',
  transfer: 'Transfer Bank',
  card: 'Kartu Debit/Kredit',
  other: 'Lainnya',
  channel: 'Lewat Kanal',
}

/** Tunai dan Lewat Kanal ada di setiap usaha dan tidak bisa dihapus. Tunai diatur per outlet di pengaturan outlet. */
export const isSystemKind = (kind: PaymentKind) => kind === 'cash' || kind === 'channel'

/** Jenis yang bisa dipilih saat menambah metode. */
export const addableKinds = paymentKinds.filter(k => !isSystemKind(k))

export const isAddableKind = (value: string): value is PaymentKind => (addableKinds as readonly string[]).includes(value)

export const paymentKindHint: Record<PaymentKind, string> = {
  cash: 'Masuk laci kas. Bisa dinonaktifkan di outlet yang tidak menerima tunai.',
  qris: 'QRIS statis; kasir mencatat setelah pembayaran masuk.',
  transfer: 'Kasir mencatat setelah transfer diterima.',
  card: 'Lewat mesin EDC; kasir mencatat setelah transaksi berhasil.',
  other: 'Misalnya dompet digital atau voucher.',
  channel: 'Dipakai otomatis untuk pesanan dari kanal online.',
}

/** Urutan tampil: menurut jenis, lalu nama. */
export function sortMethods<T extends { kind: PaymentKind; name: string }>(methods: T[]): T[] {
  return [...methods].sort(
    (a, b) => paymentKinds.indexOf(a.kind) - paymentKinds.indexOf(b.kind) || a.name.localeCompare(b.name, 'id'),
  )
}
