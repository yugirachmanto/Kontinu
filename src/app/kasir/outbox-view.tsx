'use client'

import { LoaderCircle } from 'lucide-react'
import { formatTime } from '@/lib/devices'
import { formatRupiah } from '@/lib/menu'
import { failedEntries, pendingEntries, type Entry, type SaleMeta } from '@/lib/outbox'
import type { KitchenMeta, TableChangeMeta } from '@/lib/table-order'
import { isVoidMeta, voidReasonName } from '@/lib/void'
import { Sheet } from './sheet'

const kindName: Record<Entry['kind'], string> = { open_shift: 'Buka Shift', sale: 'Penjualan', void: 'Void', close_shift: 'Tutup Shift', kitchen: 'Kirim ke Dapur', table: 'Pindah/Gabung Meja' }

/** Penanda di kepala layar: Online, Offline dengan jumlah menunggu, atau Perlu Tindakan. */
export function StatusChip({
  online,
  pending,
  failed,
  sending,
  onClick,
}: {
  online: boolean
  pending: number
  failed: number
  sending: boolean
  onClick: () => void
}) {
  const label =
    failed > 0
      ? `${failed} Perlu Tindakan`
      : pending > 0
        ? sending
          ? `Mengirim ${pending}…`
          : `${online ? 'Online' : 'Offline'} · ${pending} Menunggu`
        : online
          ? 'Online'
          : 'Offline'
  const tone = failed > 0 ? 'border-error text-error' : pending === 0 && online ? 'tag-ok' : ''
  return (
    <button type="button" className={`tag ${tone} hover:border-ink-muted`} onClick={onClick} aria-label={`Antrean: ${label}`}>
      {sending && pending > 0 && failed === 0 && <LoaderCircle className="spin size-3.5" aria-hidden="true" />}
      {label}
    </button>
  )
}

function describe(entry: Entry, timezone: string) {
  if (entry.kind === 'sale' && entry.meta) {
    const m = entry.meta as SaleMeta
    return `${m.bill_number} · ${formatTime(m.ordered_at, timezone)} · ${m.label} · ${formatRupiah(m.total)}`
  }
  if (entry.kind === 'void' && isVoidMeta(entry.meta)) {
    const m = entry.meta
    const what = m.kind === 'full' ? 'Struk utuh' : 'Sebagian'
    return `${m.bill_number} · ${formatTime(m.voided_at, timezone)} · ${what} · ${voidReasonName[m.reason]} · Kembali ${formatRupiah(m.refund)} ${m.method}`
  }
  if (entry.kind === 'kitchen' && entry.meta) {
    const m = entry.meta as KitchenMeta
    const count = m.lines.reduce((sum, l) => sum + l.qty, 0)
    return `Meja ${m.table_name} · ${formatTime(m.sent_at, timezone)} · ${count} item`
  }
  if (entry.kind === 'table' && entry.meta) {
    const m = entry.meta as TableChangeMeta
    const what = m.action === 'move' ? `Meja ${m.from_name} pindah ke Meja ${m.to_name}` : `Meja ${m.from_name} digabung ke Meja ${m.to_name}`
    return `${what} · ${formatTime(entry.created_at, timezone)}`
  }
  return formatTime(entry.created_at, timezone)
}

/** Isi antrean: yang menunggu terkirim dan yang ditolak server. Tidak ada tombol hapus. */
export function OutboxSheet({
  entries,
  sending,
  timezone,
  onSend,
  onRetry,
  onClose,
}: {
  entries: readonly Entry[]
  sending: boolean
  timezone: string
  onSend: () => void
  onRetry: (entry: Entry) => void
  onClose: () => void
}) {
  const failed = failedEntries(entries)
  const pending = pendingEntries(entries)
  return (
    <Sheet
      title="Antrean Kasir"
      onClose={onClose}
      footer={
        <button type="button" className="btn btn-primary btn-block btn-lg" onClick={onSend} disabled={sending || pending.length === 0}>
          {sending ? 'Mengirim…' : 'Kirim Sekarang'}
        </button>
      }
    >
      {failed.length === 0 && pending.length === 0 && <p className="text-ink-muted">Semua catatan sudah terkirim ke server.</p>}

      {failed.length > 0 && (
        <section className="space-y-2">
          <h3 className="font-semibold text-error">Perlu Tindakan</h3>
          <p className="small text-ink-muted">
            Ditolak server. Catatan ini tetap tersimpan di tablet dan tidak bisa dihapus. Bereskan penyebabnya (misalnya izin, langganan, atau
            perangkat), lalu kirim ulang, atau hubungi pemilik usaha.
          </p>
          <ul className="divide-y divide-line rounded-md border border-line">
            {failed.map(e => (
              <li key={e.key} className="space-y-1 px-3 py-2">
                <p className="font-semibold">{kindName[e.kind]}</p>
                <p className="small text-ink-muted">{describe(e, timezone)}</p>
                <p className="small text-error">{e.error}</p>
                <button type="button" className="btn" onClick={() => onRetry(e)} disabled={sending}>
                  Kirim Ulang
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {pending.length > 0 && (
        <section className="space-y-2">
          <h3 className="font-semibold">Menunggu Terkirim</h3>
          <p className="small text-ink-muted">Dikirim berurutan saat tersambung. Aman bila tablet dimatikan.</p>
          <ul className="divide-y divide-line rounded-md border border-line">
            {pending.map(e => (
              <li key={e.key} className="px-3 py-2">
                <p className="font-semibold">{kindName[e.kind]}</p>
                <p className="small text-ink-muted">{describe(e, timezone)}</p>
                {e.error && e.attempts > 0 && <p className="small text-ink-muted">Percobaan {e.attempts}: {e.error}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </Sheet>
  )
}
