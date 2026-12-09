'use client'

import { Printer } from 'lucide-react'
import { formatTime } from '@/lib/devices'
import { formatRupiah } from '@/lib/menu'
import type { Entry } from '@/lib/outbox'
import { rawbtUrl, type RawbtLinkFormat } from '@/lib/printing/escpos'
import { elapsed, kitchenTicket, ticketLines, ticketNumber, type DiningTable, type KitchenMeta, type LocalTableOrder, type TableArea } from '@/lib/table-order'

/** Bentuk tautan RawBT yang dipilih di halaman Uji Cetak. */
export function printFormat(): RawbtLinkFormat {
  try {
    return localStorage.getItem('kontinu.uji-cetak.format') === 'intent' ? 'intent' : 'rawbt'
  } catch {
    return 'rawbt'
  }
}

/** Kirim tiket dapur ke RawBT. Hasil cetak tidak bisa diketahui; kasir yang menandai sudah tercetak. */
export function printKitchen(entry: Entry, timezone: string) {
  const meta = entry.meta as KitchenMeta
  window.location.href = rawbtUrl([kitchenTicket({ ...meta, lines: ticketLines(entry) }, ticketNumber(entry), timezone)], printFormat())
}

/** Daftar meja per area: kosong, atau terisi dengan total sementara dan lama terbuka. */
export function TableBoard({
  areas,
  tables,
  open,
  totals,
  now,
  onPick,
}: {
  areas: TableArea[]
  tables: DiningTable[]
  open: Map<string, LocalTableOrder>
  totals: Map<string, number>
  now: Date
  onPick: (table: DiningTable) => void
}) {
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
                  const drafts = order?.drafts.length ?? 0
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className={`flex min-h-20 flex-col items-start justify-between rounded-md border p-3 text-left ${
                        order ? 'border-brand bg-surface-300' : 'border-line bg-surface-200 hover:bg-surface-300'
                      }`}
                      onClick={() => onPick(t)}
                    >
                      <span className="text-lg font-semibold leading-tight">{t.name}</span>
                      {order ? (
                        <span className="small w-full">
                          <span className="block font-mono">{formatRupiah(totals.get(order.id) ?? 0)}</span>
                          <span className="block text-ink-muted">
                            {elapsed(order.opened_at, now)}
                            {drafts > 0 && ' · Belum Dikirim'}
                          </span>
                        </span>
                      ) : (
                        <span className="small text-ink-muted">Kosong</span>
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
                    · {formatTime(meta.sent_at, timezone)} · {count} item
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
