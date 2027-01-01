/**
 * Rekap shift dalam bentuk teks chat (WhatsApp): disusun di tablet saat shift ditutup, atau dari
 * data server di halaman Shift. Teks memakai *tebal* dan • gaya WhatsApp.
 */
import { formatRupiah } from './menu'
import type { Entry, SaleMeta } from './outbox'
import type { VoidMeta } from './void'

export interface ShiftRecap {
  outlet: string
  shiftNumber: number | null
  businessDate: string
  openedAt: string
  closedAt: string
  timeZone: string
  cashier: string
  transactions: number
  voids: number
  portions: number
  /** Uang masuk per metode bayar, urut seperti di daftar metode. */
  payments: { name: string; amount: number }[]
  /** Uang yang dikembalikan karena void. */
  refunds: number
  discount: number
  compliment: number
  /** Kosong bila outlet tidak memakai tunai. */
  cash: { opening: number; expected: number; counted: number } | null
  /** Sebagian data masih di tablet, belum diterima server. */
  unsynced?: boolean
}

const formatDay = (date: string) =>
  new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  )

const formatClock = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(new Date(iso))

export function shiftRecapText(r: ShiftRecap): string {
  const title = `*Rekap ${r.shiftNumber ? `Shift ${r.shiftNumber}` : 'Shift'} – ${r.outlet}*`
  const lines = [title, `${formatDay(r.businessDate)} · ${formatClock(r.openedAt, r.timeZone)}–${formatClock(r.closedAt, r.timeZone)}`]
  if (r.cashier) lines.push(`Kasir: ${r.cashier}`)
  lines.push('', `Transaksi: ${r.transactions}${r.voids ? ` (void ${r.voids})` : ''}`, `Porsi terjual: ${r.portions}`)

  const paid = r.payments.filter(p => p.amount !== 0)
  lines.push('', 'Pembayaran')
  if (paid.length === 0) lines.push('• Belum ada')
  for (const p of paid) lines.push(`• ${p.name}: ${formatRupiah(p.amount)}`)
  const total = paid.reduce((sum, p) => sum + p.amount, 0)
  lines.push(`Total: ${formatRupiah(total)}`)
  if (r.refunds) lines.push(`Dikembalikan (void): ${formatRupiah(r.refunds)}`)

  if (r.discount || r.compliment) {
    lines.push(
      '',
      [r.discount ? `Diskon: ${formatRupiah(r.discount)}` : '', r.compliment ? `Compliment: ${formatRupiah(r.compliment)}` : '']
        .filter(Boolean)
        .join(' · '),
    )
  }

  if (r.cash) {
    const diff = r.cash.counted - r.cash.expected
    const diffText = diff === 0 ? 'pas' : diff > 0 ? `lebih ${formatRupiah(diff)}` : `kurang ${formatRupiah(-diff)}`
    lines.push(
      '',
      'Kas',
      `• Modal awal: ${formatRupiah(r.cash.opening)}`,
      `• Seharusnya: ${formatRupiah(r.cash.expected)}`,
      `• Dihitung: ${formatRupiah(r.cash.counted)}`,
      `• Selisih: ${diffText}`,
    )
  }
  if (r.unsynced) lines.push('', '_Sebagian data belum terkirim ke server; angka bisa berubah setelah tersinkron._')
  return lines.join('\n')
}

interface SalePayload {
  items?: { qty: number }[]
  payments?: { method_id: string; amount?: number; tendered?: number }[]
}

/** Metode bayar dari salinan di tablet: id ke nama, dan urutannya. */
export interface RecapMethod {
  id: string
  name: string
  kind: string
}

/**
 * Angka rekap dari antrean tablet untuk satu shift: penjualan yang tidak ditolak dan void-nya.
 * Tunai dihitung dari uang yang masuk laci (tanpa kembalian); kanal online dari total pesanan.
 */
export function localRecapNumbers(entries: readonly Entry[], shiftId: string, methods: readonly RecapMethod[]) {
  const sales = entries.filter(e => e.kind === 'sale' && e.shift_id === shiftId && e.status !== 'failed')
  const voids = entries.filter(e => e.kind === 'void' && e.shift_id === shiftId && e.status !== 'failed')
  const byName = new Map<string, number>()
  const add = (name: string, amount: number) => byName.set(name, (byName.get(name) ?? 0) + amount)
  const nameOf = new Map(methods.map(m => [m.id, m.name]))
  const cashName = methods.find(m => m.kind === 'cash')?.name ?? 'Tunai'
  let portions = 0
  let discount = 0
  let compliment = 0
  const sold = new Set<unknown>()
  for (const e of sales) {
    const meta = e.meta as SaleMeta
    const payload = e.payload as SalePayload
    sold.add(e.payload.id)
    portions += (payload.items ?? []).reduce((sum, i) => sum + i.qty, 0)
    discount += meta.discount ?? 0
    compliment += meta.compliment ?? 0
    const nonCash = (payload.payments ?? []).filter(p => typeof p.amount === 'number')
    for (const p of nonCash) add(nameOf.get(p.method_id) ?? 'Non-Tunai', p.amount!)
    if (meta.cash) add(cashName, meta.cash)
    // Pesanan kanal online tidak punya pembayaran di kasir: masuk atas nama kanalnya.
    if (!payload.payments?.length && meta.total > 0) add(meta.payment, meta.total)
  }
  // Porsi terjual sesudah void, sama seperti hitungan server.
  for (const e of voids) {
    const meta = e.meta as { order_id?: string; lines?: Record<string, number> }
    if (sold.has(meta.order_id)) portions -= Object.values(meta.lines ?? {}).reduce((sum, qty) => sum + qty, 0)
  }
  const order = new Map(methods.map((m, i) => [m.name, i]))
  const payments = [...byName.entries()]
    .map(([name, amount]) => ({ name, amount }))
    .sort((a, b) => (order.get(a.name) ?? 99) - (order.get(b.name) ?? 99) || a.name.localeCompare(b.name, 'id'))
  return {
    transactions: sales.length,
    voids: voids.length,
    portions,
    payments,
    refunds: voids.reduce((sum, e) => sum + ((e.meta as VoidMeta | undefined)?.refund ?? 0), 0),
    discount,
    compliment,
    unsynced: [...sales, ...voids].some(e => e.status !== 'sent'),
  }
}
