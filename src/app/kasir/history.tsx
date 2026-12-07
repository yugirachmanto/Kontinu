'use client'

import { ChevronLeft } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { BillDetail, SalesSummaryCard } from '@/components/bill-detail'
import { cashierError } from '@/lib/cashier'
import { formatTime, type PairedDevice } from '@/lib/devices'
import { formatRupiah } from '@/lib/menu'
import { billSelect, orderLabel, paymentLabel, received, summarize, toSaleBill, type SaleBill } from '@/lib/sales-history'
import { browserClient } from '@/lib/supabase/browser'
import { Sheet } from './sale'

type Loaded = { kind: 'loading' } | { kind: 'denied' } | { kind: 'failed'; message: string } | { kind: 'ready'; bills: SaleBill[] }

/** Riwayat shift yang sedang buka, di atas layar jual. Layar jual tetap terpasang di belakang, jadi keranjang tidak hilang. */
export function ShiftHistory({
  device,
  shiftId,
  shiftNumber,
  timezone,
  onBack,
}: {
  device: PairedDevice
  shiftId: string
  shiftNumber: number
  timezone: string
  onBack: () => void
}) {
  const [state, setState] = useState<Loaded>({ kind: 'loading' })
  const [open, setOpen] = useState<SaleBill | null>(null)

  const load = useCallback(async () => {
    setState({ kind: 'loading' })
    const supabase = browserClient()
    const can = await supabase.rpc('can_i', { target_business: device.business_id, target_permission: 'view_sales' })
    if (can.error) {
      setState({ kind: 'failed', message: cashierError(can.error) })
      return
    }
    if (can.data !== true) {
      setState({ kind: 'denied' })
      return
    }
    const { data, error } = await supabase
      .from('bills')
      .select(billSelect)
      .eq('orders.shift_id', shiftId)
      .order('paid_at', { ascending: false })
      .limit(500)
    if (error) setState({ kind: 'failed', message: cashierError(error) })
    else setState({ kind: 'ready', bills: data.map(toSaleBill) })
  }, [device.business_id, shiftId])

  useEffect(() => {
    void load()
  }, [load])

  const summary = useMemo(() => (state.kind === 'ready' ? summarize(state.bills) : null), [state])

  return (
    <div className="fixed inset-0 z-30 overflow-y-auto bg-surface-100">
      <main className="page space-y-4">
        <header className="flex items-center gap-2">
          <button type="button" className="btn btn-ghost btn-icon tip tip-right" onClick={onBack} aria-label="Kembali ke Penjualan" data-tip="Kembali">
            <ChevronLeft className="size-5" />
          </button>
          <h1 className="flex-1 text-2xl font-bold">Riwayat Shift {shiftNumber}</h1>
          <button type="button" className="btn" onClick={() => void load()} disabled={state.kind === 'loading'}>
            Muat Ulang
          </button>
        </header>

        {state.kind === 'loading' && <p className="small text-ink-muted">Memuat…</p>}
        {state.kind === 'denied' && (
          <p className="card small text-ink-muted">Anda tidak punya izin Lihat Penjualan. Izin ini diberikan pemilik usaha di back office.</p>
        )}
        {state.kind === 'failed' && <p className="card text-error">{state.message}</p>}

        {state.kind === 'ready' && summary && (
          <>
            <SalesSummaryCard summary={summary} />
            {state.bills.length === 0 ? (
              <p className="card small text-ink-muted">Belum ada struk di shift ini.</p>
            ) : (
              <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
                {state.bills.map(bill => (
                  <li key={bill.id}>
                    <button type="button" className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-surface-100" onClick={() => setOpen(bill)}>
                      <span className="min-w-0">
                        <span className="block font-mono font-semibold">{bill.number}</span>
                        <span className="small block truncate text-ink-muted">
                          {formatTime(bill.paid_at, timezone)} · {orderLabel(bill)} · {paymentLabel(bill)}
                        </span>
                      </span>
                      <span className="shrink-0 font-mono">{formatRupiah(received(bill))}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </main>

      {open && (
        <Sheet
          title={`Struk ${open.number}`}
          onClose={() => setOpen(null)}
          footer={
            <button type="button" className="btn btn-block btn-lg" onClick={() => setOpen(null)}>
              Tutup
            </button>
          }
        >
          <BillDetail bill={open} timezone={timezone} />
        </Sheet>
      )}
    </div>
  )
}
