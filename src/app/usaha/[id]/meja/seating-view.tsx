'use client'

import { RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { formatTime } from '@/lib/devices'
import { orderTag, tableState, type Seating, type TableState, type Unseated } from '@/lib/seating'
import type { DiningTable, LocalTableOrder, TableArea } from '@/lib/table-order'
import { useSeating } from '../../../kasir/seating'
import { TableBoard, TableSheet, UnseatedList } from '../../../kasir/tables'

const none = new Map<string, LocalTableOrder>()
const noTotals = new Map<string, number>()
const noIds = new Set<string>()

/** Papan meja bersama di HP; status dari server, disegarkan tiap 15 detik. */
export function SeatingView({ outletId, timezone, areas, tables }: { outletId: string; timezone: string; areas: TableArea[]; tables: DiningTable[] }) {
  const seating = useSeating(outletId, tables.length > 0, `seating-outlet:${outletId}`)
  const [assigning, setAssigning] = useState<Unseated | null>(null)
  const [sheet, setSheet] = useState<{ table: DiningTable; state: TableState; join: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [notice, setNotice] = useState('')
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(timer)
  }, [])

  const seats = useMemo(() => new Map<string, Seating>((seating.board?.seatings ?? []).map(x => [x.table_id, x])), [seating.board])
  const unseated = seating.board?.unseated ?? []
  // Pesanan yang sedang dipasangkan sudah dipasangkan dari perangkat lain: lepaskan.
  useEffect(() => {
    if (assigning && seating.board && !seating.board.unseated.some(u => u.order_id === assigning.order_id)) setAssigning(null)
  }, [assigning, seating.board])

  if (tables.length === 0) {
    return <p className="card small text-ink-muted">Belum ada meja di outlet ini. Tambahkan di Outlet, tab Meja.</p>
  }

  const counts = { occupied: 0, cleaning: 0 }
  for (const t of tables) {
    const s = tableState(undefined, seats.get(t.id), noIds)
    if (s === 'cleaning') counts.cleaning++
    else if (s !== 'free') counts.occupied++
  }

  async function assignTo(table: DiningTable, join: boolean) {
    if (!assigning) return
    const target = assigning
    setBusy(true)
    const error = await seating.act('seat_order', { target_order: target.order_id, target_table: table.id, join_occupied: join })
    setBusy(false)
    if (error) {
      if (sheet) setMessage(error)
      else setNotice(error)
      return
    }
    setAssigning(null)
    setSheet(null)
    setNotice(`${orderTag(target)} duduk di Meja ${table.name}.`)
  }

  async function tableAction(fn: 'leave_table' | 'table_ready', table: DiningTable) {
    setBusy(true)
    const error = await seating.act(fn, { target_table: table.id })
    setBusy(false)
    if (error) return setMessage(error)
    setSheet(null)
    setNotice(fn === 'leave_table' ? `Meja ${table.name} perlu dibersihkan.` : `Meja ${table.name} siap dipakai.`)
  }

  function pick(table: DiningTable, state: TableState) {
    setMessage('')
    setNotice('')
    if (assigning && state === 'free') return void assignTo(table, false)
    setSheet({ table, state, join: Boolean(assigning) && state !== 'cleaning' })
  }

  if (seating.denied) {
    return <p className="small text-ink-muted">Anda tidak punya izin Atur Tempat Duduk di outlet ini.</p>
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="small text-ink-muted">
          {counts.occupied} Terisi · {counts.cleaning} Perlu Dibersihkan · {unseated.length} Belum Dapat Meja
        </p>
        <button
          type="button"
          className="btn btn-icon tip tip-left"
          data-tip="Perbarui"
          aria-label="Perbarui status meja"
          onClick={() => void seating.refresh()}
        >
          <RefreshCw className="size-4" />
        </button>
      </div>
      {!seating.board && <p className="small text-ink-muted">Memuat status meja…</p>}
      {seating.stale && (
        <p role="status" className="small rounded-md border border-line bg-surface-200 px-3 py-2">
          Tidak tersambung.{seating.at ? ` Status meja dari ${formatTime(seating.at, timezone)}.` : ''} Perubahan meja hanya bisa saat online.
        </p>
      )}
      {notice && (
        <p role="status" className="small rounded-md border border-line bg-surface-200 px-3 py-2">
          {notice}
        </p>
      )}
      <UnseatedList
        orders={unseated}
        assigning={assigning?.order_id ?? null}
        onAssign={o => {
          setNotice('')
          setAssigning(a => (a?.order_id === o.order_id ? null : o))
        }}
      />
      {assigning && (
        <div className="sticky top-16 z-10 flex items-center justify-between gap-3 rounded-md border border-brand bg-surface-300 px-3 py-2">
          <p className="small">
            Ketuk meja untuk <span className="font-semibold">{orderTag(assigning)}</span>.
          </p>
          <button type="button" className="btn shrink-0" onClick={() => setAssigning(null)} disabled={busy}>
            Batal
          </button>
        </div>
      )}
      {seating.board && (
        <TableBoard
          areas={areas}
          tables={tables}
          open={none}
          totals={noTotals}
          now={now}
          seats={seats}
          localIds={noIds}
          atCashier={false}
          onPick={pick}
        />
      )}
      {sheet && (
        <TableSheet
          table={sheet.table}
          state={sheet.state}
          seat={seats.get(sheet.table.id)}
          assigning={assigning}
          join={sheet.join}
          busy={busy}
          message={message}
          timezone={timezone}
          atCashier={false}
          onClose={() => {
            setSheet(null)
            setMessage('')
          }}
          onJoin={() => void assignTo(sheet.table, true)}
          onLeave={() => void tableAction('leave_table', sheet.table)}
          onReady={() => void tableAction('table_ready', sheet.table)}
        />
      )}
    </div>
  )
}
