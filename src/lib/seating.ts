/**
 * Tempat duduk: status meja dari server (Terisi, Perlu Dibersihkan), digabung dengan pesanan meja
 * yang terbuka di tablet ini. Lihat migrasi 20261209130100_seatings.
 */
import type { LocalTableOrder } from './table-order'

export interface SeatedOrder {
  order_id: string
  bill_number: string
  queue_number: number | null
  customer_label: string | null
}

export interface Seating {
  seating_id: string
  table_id: string
  table_name: string
  status: 'occupied' | 'cleaning'
  seated_at: string
  left_at: string | null
  /** Tagihan meja (bayar di akhir) yang masih terbuka di server. */
  open_table_order_id: string | null
  /** Meja ini digabung ke meja lain: nama meja utamanya. */
  linked_table_name?: string | null
  orders: SeatedOrder[]
}

export interface Unseated extends SeatedOrder {
  paid_at: string
  items: string | null
}

export interface SeatingBoard {
  seatings: Seating[]
  unseated: Unseated[]
}

/**
 * Status satu meja di tablet:
 * - open: pesanan meja terbuka di tablet ini (termasuk meja yang digabung ke pesanan itu);
 * - billed: tagihan meja terbuka di perangkat lain;
 * - occupied: terisi, sudah bayar;
 * - cleaning: Perlu Dibersihkan;
 * - free: Kosong.
 */
export type TableState = 'free' | 'open' | 'billed' | 'occupied' | 'cleaning'

export function tableState(
  local: LocalTableOrder | undefined,
  seat: Seating | undefined,
  localIds: Set<string>,
  openIds: Set<string> = new Set(),
): TableState {
  if (local) return 'open'
  if (!seat) return 'free'
  if (seat.status === 'cleaning') return 'cleaning'
  if (seat.open_table_order_id && openIds.has(seat.open_table_order_id)) return 'open'
  // Tagihan yang sudah dibayar di tablet ini tetapi belum terkirim: anggap sudah bayar.
  if (seat.open_table_order_id && !localIds.has(seat.open_table_order_id)) return 'billed'
  return 'occupied'
}

/** Penanda pesanan langsung: antrean, nama pelanggan, atau nomor struk. */
export function orderTag(o: Pick<SeatedOrder, 'bill_number' | 'queue_number' | 'customer_label'>): string {
  const head = o.queue_number ? `Antrean ${o.queue_number}` : o.bill_number
  return o.customer_label ? `${head} · ${o.customer_label}` : head
}

/** Pesan untuk hasil pilih meja saat bayar; null bila berhasil. */
export function seatProblem(result: string | null | undefined, table: string): string | null {
  switch (result) {
    case 'occupied':
      return `Meja ${table} ternyata sudah terisi. Pesanan masuk daftar Belum Dapat Meja.`
    case 'cleaning':
      return `Meja ${table} belum dibersihkan. Pesanan masuk daftar Belum Dapat Meja.`
    case 'invalid':
      return `Meja ${table} tidak bisa dipakai. Pesanan masuk daftar Belum Dapat Meja.`
    default:
      return null
  }
}
