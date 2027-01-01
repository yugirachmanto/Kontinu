'use client'

import { ChevronLeft, Printer } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { BillDetail, SalesSummaryCard } from '@/components/bill-detail'
import { cashierError } from '@/lib/cashier'
import { formatTime, type PairedDevice } from '@/lib/devices'
import { formatRupiah } from '@/lib/menu'
import { withPaper, type PaperMm } from '@/lib/printing/escpos'
import { receiptDocument, type ReceiptHeader } from '@/lib/receipt'
import { pendingEntries, type Entry, type LocalShift, type SaleMeta } from '@/lib/outbox'
import {
  billSelect,
  hasCompliment,
  hasDiscount,
  orderLabel,
  paymentLabel,
  received,
  refundedOf,
  sourceFromBill,
  summarize,
  toSaleBill,
  voidStatusName,
  type SaleBill,
} from '@/lib/sales-history'
import { browserClient } from '@/lib/supabase/browser'
import { remaining, sourceFromEntry, withQueuedVoids, type RefundOption, type VoidMeta, type VoidSource } from '@/lib/void'
import { printJobs } from './print'
import { cachedMethods } from './sale'
import { Sheet } from './sheet'
import { sendCommand, type Outbox } from './use-outbox'
import { VoidSheet } from './void-sheet'

/** Status void menurut sisa item: kosong bila belum ada yang di-void. */
function voidTag(src: VoidSource): string {
  if (src.lines.every(l => remaining(l) <= 0)) return voidStatusName.full
  return src.lines.some(l => l.voided > 0) ? voidStatusName.partial : ''
}

const voidable = (src: VoidSource) => src.lines.some(l => remaining(l) > 0)

type Loaded =
  | { kind: 'loading' }
  | { kind: 'denied' }
  | { kind: 'offline' }
  | { kind: 'failed'; message: string }
  | { kind: 'ready'; bills: SaleBill[] }

/** Riwayat shift yang sedang buka, di atas layar jual. Layar jual tetap terpasang di belakang, jadi keranjang tidak hilang. */
export function ShiftHistory({
  device,
  shift,
  outbox,
  online,
  timezone,
  userId,
  canVoid,
  cashEnabled,
  receiptHeader,
  receiptPrinter,
  receiptPaper = 58,
  onBack,
}: {
  device: PairedDevice
  shift: LocalShift
  outbox: Outbox
  online: boolean
  timezone: string
  userId: string
  /** Kasir ini punya izin Void Penjualan; tanpa izin, void perlu PIN penyetuju. */
  canVoid: boolean
  /** Tunai aktif di outlet ini; bila tidak, refund tunai hanya untuk struk yang dibayar tunai. */
  cashEnabled: boolean
  /** Kepala struk saat ini, dipasang ke cetak ulang. */
  receiptHeader?: ReceiptHeader
  /** Alamat printer LAN struk; hanya diisi untuk outlet Mode Lengkap. */
  receiptPrinter?: string
  receiptPaper?: PaperMm
  onBack: () => void
}) {
  const entries = useMemo(() => outbox.entries ?? [], [outbox.entries])
  const [state, setState] = useState<Loaded>({ kind: 'loading' })
  const [open, setOpen] = useState<SaleBill | null>(null)
  const [voiding, setVoiding] = useState<VoidSource | null>(null)
  const [methods, setMethods] = useState<RefundOption[]>([])
  const [notice, setNotice] = useState('')

  useEffect(() => {
    void cachedMethods(device).then(setMethods)
  }, [device])

  // Penjualan shift ini dari antrean tablet. Struk server tampil: hanya yang belum terkirim atau
  // ditolak. Struk server tidak bisa dimuat (offline): semua, supaya tetap bisa di-void.
  const fromServer = state.kind === 'ready' || state.kind === 'loading'
  const tabletSales = useMemo(
    () =>
      entries
        .filter(e => e.kind === 'sale' && e.shift_id === shift.id && (!fromServer || e.status !== 'sent'))
        .reverse()
        .map(e => ({ entry: e, src: e.status === 'failed' ? null : sourceFromEntry(e, entries, methods) })),
    [entries, fromServer, methods, shift.id],
  )

  const load = useCallback(async () => {
    if (!online || !shift.synced) {
      setState({ kind: 'offline' })
      return
    }
    setState({ kind: 'loading' })
    const supabase = browserClient()
    try {
      const can = await supabase
        .rpc('can_i', { target_business: device.business_id, target_permission: 'view_sales' })
        .abortSignal(AbortSignal.timeout(8_000))
      if (can.error) return setState({ kind: 'failed', message: cashierError(can.error) })
      if (can.data !== true) return setState({ kind: 'denied' })
      const { data, error } = await supabase
        .from('bills')
        .select(billSelect)
        .eq('orders.shift_id', shift.id)
        .order('paid_at', { ascending: false })
        .limit(500)
        .abortSignal(AbortSignal.timeout(8_000))
      if (error) setState({ kind: 'failed', message: cashierError(error) })
      else setState({ kind: 'ready', bills: data.map(toSaleBill) })
    } catch {
      setState({ kind: 'offline' })
    }
  }, [device.business_id, online, shift.id, shift.synced])

  useEffect(() => {
    void load()
  }, [load])

  const summary = useMemo(() => (state.kind === 'ready' ? summarize(state.bills) : null), [state])

  const billSource = (bill: SaleBill) => withQueuedVoids(entries, sourceFromBill(bill), true)

  /** Cetak ulang struk yang tersimpan di tablet. Struk yang sudah di-void tidak dicetak ulang. */
  function reprint(e: Entry | undefined, src: VoidSource | null, billNumber: string, pending: boolean) {
    const receipt = (e?.meta as SaleMeta | undefined)?.receipt
    if (!receipt || !src || voidTag(src)) return null
    return async () => {
      const doc = withPaper(receiptDocument({ ...receipt, header: receiptHeader, billNumber, pending, copy: true }), receiptPaper)
      const { failed } = await printJobs([{ doc, ip: receiptPrinter, name: 'Struk' }])
      if (failed.length) setNotice('Printer struk tidak menjawab. Periksa printer, lalu cetak lagi.')
    }
  }

  const printOpen = open
    ? reprint(
        entries.find(e => e.kind === 'sale' && e.payload.id === open.order_id),
        billSource(open),
        open.number,
        false,
      )
    : null

  /** Tersambung dan antrean kosong: kirim langsung, supaya penolakan langsung terlihat. Selain itu antrekan. */
  async function submitVoid(request: Record<string, unknown>, meta: VoidMeta): Promise<string | null> {
    const list = outbox.entries ?? []
    let sent: Record<string, unknown> | null = null
    if (online && shift.synced && pendingEntries(list).length === 0) {
      const result = await sendCommand(device, 'void', request)
      if (!result.ok && result.kind === 'rejected') {
        if (/Muat ulang|sudah di-void/.test(result.message)) void load()
        return result.message
      }
      if (result.ok) {
        outbox.setReachable(true)
        sent = result.data
      } else outbox.setReachable(false)
    }
    if (sent) await outbox.enqueue({ kind: 'void', shift_id: shift.id, payload: request, meta, status: 'sent', result: sent })
    else await outbox.enqueue({ kind: 'void', shift_id: shift.id, payload: { ...request, offline: true }, meta })
    setVoiding(null)
    setOpen(null)
    setNotice(
      `Void struk ${meta.bill_number} ${sent ? 'tercatat' : 'tersimpan di tablet, dikirim saat tersambung'}.` +
        (meta.cash > 0 ? ` Ambil ${formatRupiah(meta.cash)} dari laci.` : ''),
    )
    if (sent) void load()
    return null
  }

  return (
    <div className="fixed inset-0 z-30 overflow-y-auto bg-surface-100">
      <main className="page space-y-4">
        <header className="flex items-center gap-2">
          <button type="button" className="btn btn-ghost btn-icon tip tip-right" onClick={onBack} aria-label="Kembali ke Penjualan" data-tip="Kembali">
            <ChevronLeft className="size-5" />
          </button>
          <h1 className="flex-1 text-2xl font-bold">{shift.number ? `Riwayat Shift ${shift.number}` : 'Riwayat Shift'}</h1>
          <button type="button" className="btn" onClick={() => void load()} disabled={state.kind === 'loading'}>
            Muat Ulang
          </button>
        </header>

        {notice && (
          <p role="status" className="card small flex items-center justify-between gap-3">
            {notice}
            <button type="button" className="btn btn-ghost" onClick={() => setNotice('')}>
              Tutup
            </button>
          </p>
        )}

        {tabletSales.length > 0 && (
          <section className="space-y-2">
            <h2 className="heading">{fromServer ? 'Belum Terkirim' : 'Penjualan di Tablet'}</h2>
            <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
              {tabletSales.map(({ entry: e, src }) => {
                const m = e.meta as SaleMeta
                const tag = src ? voidTag(src) : ''
                const print = reprint(e, src, m.bill_number, e.status !== 'sent')
                return (
                  <li key={e.key} className="flex items-center justify-between gap-3 px-4 py-3">
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1">
                        <span className="font-mono font-semibold">{m.bill_number}</span>
                        {tag && <span className="tag tag-warn">{tag}</span>}
                      </span>
                      <span className="small block truncate text-ink-muted">
                        {formatTime(m.ordered_at, timezone)} · {m.label} · {m.payment || '—'}
                      </span>
                      {e.status === 'failed' && <span className="small block text-error">Ditolak: {e.error}</span>}
                    </span>
                    <span className="shrink-0 font-mono">{formatRupiah(m.total + m.cash_rounding)}</span>
                    {print && (
                      <button type="button" className="btn btn-icon tip tip-left shrink-0" onClick={() => void print()} data-tip="Cetak Ulang Struk" aria-label={`Cetak ulang struk ${m.bill_number}`}>
                        <Printer className="size-4" />
                      </button>
                    )}
                    {src && voidable(src) && (
                      <button type="button" className="btn btn-danger shrink-0" onClick={() => setVoiding(src)}>
                        Void
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        )}

        {state.kind === 'loading' && <p className="small text-ink-muted">Memuat…</p>}
        {state.kind === 'offline' && (
          <p className="card small text-ink-muted">
            Tidak tersambung. Daftar di atas dari salinan tablet; void dari server di perangkat lain belum terlihat. Riwayat lengkap tampil saat internet kembali.
          </p>
        )}
        {state.kind === 'denied' && (
          <p className="card small text-ink-muted">Anda tidak punya izin Lihat Penjualan. Izin ini diberikan pemilik usaha di back office.</p>
        )}
        {state.kind === 'failed' && <p className="card text-error">{state.message}</p>}

        {state.kind === 'ready' && summary && (
          <>
            <SalesSummaryCard summary={summary} />
            {state.bills.length === 0 ? (
              <p className="card small text-ink-muted">Belum ada struk terkirim di shift ini.</p>
            ) : (
              <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
                {state.bills.map(bill => (
                  <li key={bill.id}>
                    <button type="button" className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-surface-100" onClick={() => setOpen(bill)}>
                      <span className="min-w-0">
                        <span className="flex flex-wrap items-center gap-1">
                          <span className="font-mono font-semibold">{bill.number}</span>
                          {hasDiscount(bill) && <span className="tag">Diskon</span>}
                          {hasCompliment(bill) && <span className="tag">Compliment</span>}
                          {bill.void_status !== 'none' && <span className="tag tag-warn">{voidStatusName[bill.void_status]}</span>}
                          {bill.approval_issue && <span className="tag border-error text-error">Persetujuan Perlu Dicek</span>}
                        </span>
                        <span className="small block truncate text-ink-muted">
                          {formatTime(bill.paid_at, timezone)} · {orderLabel(bill)} · {paymentLabel(bill)}
                        </span>
                      </span>
                      <span className="shrink-0 text-right font-mono">
                        {formatRupiah(received(bill) - refundedOf(bill))}
                        {refundedOf(bill) > 0 && <span className="small block text-ink-muted line-through">{formatRupiah(received(bill))}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </main>

      {open && !voiding && (
        <Sheet
          title={`Struk ${open.number}`}
          onClose={() => setOpen(null)}
          footer={
            <div className="flex gap-2">
              {voidable(billSource(open)) && (
                <button type="button" className="btn btn-danger btn-lg" onClick={() => setVoiding(billSource(open))}>
                  Void
                </button>
              )}
              {printOpen && (
                <button type="button" className="btn btn-lg flex-1" onClick={() => void printOpen()}>
                  <Printer className="size-4" />
                  Cetak Ulang
                </button>
              )}
              <button type="button" className={`btn btn-lg ${printOpen ? '' : 'flex-1'}`} onClick={() => setOpen(null)}>
                Tutup
              </button>
            </div>
          }
        >
          <BillDetail bill={open} timezone={timezone} />
        </Sheet>
      )}

      {voiding && (
        <VoidSheet
          device={device}
          src={voiding}
          methods={methods}
          can={canVoid}
          cashEnabled={cashEnabled}
          userId={userId}
          shiftId={shift.id}
          onSubmit={submitVoid}
          onClose={() => setVoiding(null)}
        />
      )}
    </div>
  )
}
