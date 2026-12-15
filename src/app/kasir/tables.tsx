'use client'

import { Printer } from 'lucide-react'
import { formatTime } from '@/lib/devices'
import { formatRupiah } from '@/lib/menu'
import type { Entry } from '@/lib/outbox'
import { elapsed, kitchenTicket, ticketLines, ticketNumber, type DiningTable, type KitchenMeta, type LocalTableOrder, type TableArea } from '@/lib/table-order'
import { orderTag, tableState, type Seating, type TableState, type Unseated } from '@/lib/seating'
import { printDocs } from './print'
import { Sheet } from './sheet'

/** Kirim tiket dapur ke RawBT. Hasil cetak tidak bisa diketahui; kasir yang menandai sudah tercetak. */
export function printKitchen(entry: Entry, timezone: string) {
  const meta = entry.meta as KitchenMeta
  printDocs([kitchenTicket({ ...meta, lines: ticketLines(entry) }, ticketNumber(entry), timezone)])
}

/** Daftar meja per area dengan statusnya: Kosong, Terisi (belum atau sudah bayar), Perlu Dibersihkan. */
export function TableBoard({
  areas,
  tables,
  open,
  totals,
  now,
  seats,
  localIds,
  atCashier = true,
  notes,
  onPick,
}: {
  areas: TableArea[]
  tables: DiningTable[]
  open: Map<string, LocalTableOrder>
  totals: Map<string, number>
  now: Date
  /** Tempat duduk aktif dari server, per meja. */
  seats: Map<string, Seating>
  /** Semua pesanan meja di tablet ini (terbuka dan sudah dibayar). */
  localIds: Set<string>
  /** Tagihan yang terbuka di kasir disebut "perangkat lain" hanya di tablet kasir. */
  atCashier?: boolean
  /** Keterangan tambahan per meja terisi, misalnya jumlah tamu di HP pelayan. */
  notes?: Map<string, string>
  onPick: (table: DiningTable, state: TableState) => void
}) {
  const openIds = new Set([...open.values()].map(o => o.id))
  if (tables.length === 0) {
    return <p className="card small text-ink-muted">Belum ada meja di outlet ini. Tambahkan di back office: Outlet, tab Meja.</p>
  }
  return (
    <div className="space-y-4">
      {areas
        .filter(a => tables.some(t => t.area_id === a.id))
        .map(a => (
          <section key={a.id} className="space-y-2">
            <h2 className="small font-semibold text-ink-muted">{a.name}</h2>
            <div className="grid grid-cols-3 gap-2">
              {tables
                .filter(t => t.area_id === a.id)
                .map(t => {
                  const order = open.get(t.id)
                  const seat = seats.get(t.id)
                  const state = tableState(order, seat, localIds, openIds)
                  const drafts = order?.drafts.length ?? 0
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className={`flex min-h-20 flex-col items-start justify-between gap-1 rounded-md border p-3 text-left ${
                        state === 'free'
                          ? 'border-line bg-surface-200 hover:bg-surface-300'
                          : state === 'cleaning'
                            ? 'border-dashed border-line bg-surface-100 text-ink-muted'
                            : 'border-brand bg-surface-300'
                      }`}
                      onClick={() => onPick(t, state)}
                    >
                      <span className="text-lg font-semibold leading-tight">{t.name}</span>
                      {state === 'open' && order ? (
                        <span className="small w-full">
                          <span className="block font-mono">{formatRupiah(totals.get(order.id) ?? 0)}</span>
                          <span className="block text-ink-muted">
                            {elapsed(order.opened_at, now)}
                            {drafts > 0 && ' · Belum Dikirim'}
                          </span>
                        </span>
                      ) : state === 'free' ? (
                        <span className="small text-ink-muted">Kosong</span>
                      ) : state === 'cleaning' ? (
                        <span className="tag tag-warn">Perlu Dibersihkan</span>
                      ) : (
                        <span className="small w-full">
                          <span className={`tag ${state === 'occupied' ? 'tag-ok' : ''}`}>{state === 'occupied' ? 'Sudah Bayar' : 'Belum Bayar'}</span>
                          <span className="block text-ink-muted">
                            {seat && elapsed(seat.seated_at, now)}
                            {seat?.linked_table_name ? ` · Gabung ${seat.linked_table_name}` : state === 'billed' && atCashier && ' · perangkat lain'}
                            {notes?.get(t.id) && ` · ${notes.get(t.id)}`}
                          </span>
                        </span>
                      )}
                    </button>
                  )
                })}
            </div>
          </section>
        ))}
    </div>
  )
}

/** Pesanan Makan di Tempat yang sudah dibayar tetapi belum dipasangkan ke meja. */
export function UnseatedList({
  orders,
  assigning,
  onAssign,
}: {
  orders: Unseated[]
  assigning: string | null
  onAssign: (order: Unseated) => void
}) {
  if (orders.length === 0) return null
  return (
    <section className="space-y-2">
      <h2 className="small font-semibold text-ink-muted">Belum Dapat Meja</h2>
      <ul className="space-y-2">
        {orders.map(o => (
          <li
            key={o.order_id}
            className={`flex items-center gap-3 rounded-md border px-3 py-2 ${assigning === o.order_id ? 'border-brand bg-surface-300' : 'border-line bg-surface-200'}`}
          >
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{orderTag(o)}</p>
              {o.items && <p className="small truncate text-ink-muted">{o.items}</p>}
            </div>
            <button type="button" className={`btn shrink-0 ${assigning === o.order_id ? 'btn-primary' : ''}`} onClick={() => onAssign(o)}>
              {assigning === o.order_id ? 'Pilih di Bawah' : 'Pilih Meja'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Kiriman ke dapur untuk satu meja, dengan status kirim dan cetak. */
export function KitchenList({
  entries,
  timezone,
  onPrint,
  onMarkPrinted,
}: {
  entries: Entry[]
  timezone: string
  onPrint: (entry: Entry) => void
  onMarkPrinted: (entry: Entry) => void
}) {
  if (entries.length === 0) return null
  return (
    <section className="space-y-2 border-t border-line pt-3">
      <h3 className="font-semibold">Tiket Dapur</h3>
      <ul className="space-y-2">
        {entries.map(e => {
          const meta = e.meta as KitchenMeta
          const number = ticketNumber(e)
          const count = ticketLines(e).reduce((sum, l) => sum + l.qty, 0)
          return (
            <li key={e.key ?? meta.sent_at} className="flex items-center gap-2 rounded-md border border-line bg-surface-200 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="small">
                  <span className="font-semibold">{number ? `Kiriman ${number}` : 'Kiriman Baru'}</span>
                  <span className="text-ink-muted">
                    {' '}
                    · {formatTime(meta.sent_at, timezone, true)}
                    {meta.sent_by_name && ` · ${meta.sent_by_name}`} · {count} item
                  </span>
                </p>
                <p className="mt-1 flex flex-wrap gap-1">
                  {e.status === 'pending' && <span className="tag">Menunggu Terkirim</span>}
                  {e.status === 'failed' && <span className="tag text-error">Ditolak Server</span>}
                  {!meta.printed && <span className="tag">Belum Tercetak</span>}
                </p>
              </div>
              {!meta.printed && (
                <button type="button" className="btn" onClick={() => onMarkPrinted(e)}>
                  Sudah Tercetak
                </button>
              )}
              <button
                type="button"
                className="btn btn-icon tip tip-left"
                data-tip={meta.printed ? 'Cetak Ulang' : 'Cetak'}
                aria-label={`Cetak ${number ? `kiriman ${number}` : 'kiriman baru'}`}
                onClick={() => onPrint(e)}
              >
                <Printer className="size-4" />
              </button>
            </li>
          )
        })}
      </ul>
      {entries.some(e => e.status === 'failed') && (
        <p className="small text-error">Kiriman yang ditolak tidak masuk tagihan. Buka antrean untuk melihat alasannya, lalu kirim ulang.</p>
      )}
    </section>
  )
}

/** Panel aksi satu meja: gabungkan pesanan, Pelanggan Pulang, Meja Siap. Dipakai tablet kasir dan HP pelayan. */
export function TableSheet({
  table,
  state,
  seat,
  assigning,
  join,
  busy,
  message,
  timezone,
  atCashier,
  onClose,
  onJoin,
  onLeave,
  onReady,
  onAddOrder,
}: {
  table: DiningTable
  state: TableState
  seat: Seating | undefined
  assigning: Unseated | null
  /** Meja terisi dipilih untuk pesanan yang sedang dipasangkan: tanya gabung. */
  join: boolean
  busy: boolean
  message: string
  timezone: string
  atCashier: boolean
  onClose: () => void
  onJoin: () => void
  onLeave: () => void
  onReady: () => void
  /** Hanya di tablet kasir: buka pesanan meja baru untuk rombongan yang sama. */
  onAddOrder?: () => void
}) {
  const joining = join && assigning
  return (
    <Sheet
      title={`Meja ${table.name}`}
      onClose={onClose}
      footer={
        <div className="space-y-2">
          {message && <p role="alert" className="small text-error">{message}</p>}
          {joining ? (
            <button type="button" className="btn btn-primary btn-block btn-lg" disabled={busy} onClick={onJoin}>
              Gabung ke Meja Ini
            </button>
          ) : state === 'cleaning' ? (
            <button type="button" className="btn btn-primary btn-block btn-lg" disabled={busy} onClick={onReady}>
              Meja Siap
            </button>
          ) : state === 'occupied' ? (
            <div className="grid gap-2">
              <button type="button" className="btn btn-primary btn-block btn-lg" disabled={busy} onClick={onLeave}>
                Pelanggan Pulang
              </button>
              {onAddOrder && (
                <button type="button" className="btn btn-block btn-lg" disabled={busy} onClick={onAddOrder}>
                  Tambah Pesanan (Bayar di Akhir)
                </button>
              )}
            </div>
          ) : (
            <button type="button" className="btn btn-block btn-lg" onClick={onClose}>
              Tutup
            </button>
          )}
        </div>
      }
    >
      {joining ? (
        <p>
          Meja {table.name} sedang terisi. Gabung <span className="font-semibold">{orderTag(assigning)}</span> ke meja ini? Pilih ini hanya bila
          rombongannya sama.
        </p>
      ) : state === 'cleaning' ? (
        <p>Pelanggan sudah pulang. Tandai Meja Siap setelah meja dibersihkan; sampai itu meja tidak bisa dipilih.</p>
      ) : state === 'billed' || state === 'open' ? (
        <p>
          {atCashier
            ? 'Tagihan meja ini dibuka di perangkat kasir lain. Bayar di perangkat itu, lalu tandai Pelanggan Pulang.'
            : 'Tagihan meja ini belum dibayar. Pelanggan Pulang bisa ditandai setelah dibayar di kasir.'}
        </p>
      ) : state === 'free' ? (
        <p>Meja kosong. Untuk memasangkan pesanan, pilih dulu pesanannya di daftar Belum Dapat Meja.</p>
      ) : (
        <p>Sudah bayar. Tandai Pelanggan Pulang saat mereka meninggalkan meja.</p>
      )}
      {seat?.linked_table_name && (
        <p className="small text-ink-muted">
          Digabung dengan Meja {seat.linked_table_name}: tagihannya dibayar dari meja itu, dan kedua meja dikosongkan bersama saat Pelanggan Pulang.
        </p>
      )}
      {seat && seat.orders.length > 0 && (
        <ul className="small space-y-1">
          {seat.orders.map(o => (
            <li key={o.order_id} className="rounded-md border border-line bg-surface-200 px-3 py-2">
              {orderTag(o)}
            </li>
          ))}
        </ul>
      )}
      {seat && <p className="small text-ink-muted">Duduk sejak {formatTime(seat.seated_at, timezone)}.</p>}
    </Sheet>
  )
}
