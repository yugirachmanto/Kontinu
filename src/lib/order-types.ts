export const orderTypes = ['dine_in', 'takeaway', 'online'] as const
export type OrderType = (typeof orderTypes)[number]

export const orderTypeName: Record<OrderType, string> = {
  dine_in: 'Makan di Tempat',
  takeaway: 'Bawa Pulang',
  online: 'Online',
}

export const orderTypeHint: Record<OrderType, string> = {
  dine_in: 'Pesanan di meja. Biasanya tanpa nomor antrean karena memakai nomor meja.',
  takeaway: 'Dibawa pulang pelanggan. Nomor antrean memudahkan memanggil saat siap.',
  online: 'Dari aplikasi pesan antar, dimasukkan manual oleh kasir.',
}

export interface OrderTypeRow {
  order_type: OrderType
  enabled: boolean
  queue_number: boolean
  service_charge: boolean
}
