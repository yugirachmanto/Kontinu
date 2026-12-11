/** Perangkat kasir: status, label, dan format untuk tampilan. Aturannya ditegakkan database. */

export interface DeviceRow {
  id: string
  number: number
  name: string
  is_primary: boolean
  paired_at: string | null
  revoked_at: string | null
}

export type DeviceStatus = 'paired' | 'waiting' | 'expired' | 'revoked'

export const deviceStatusName: Record<DeviceStatus, string> = {
  paired: 'Terpasang',
  waiting: 'Menunggu Dipasang',
  expired: 'Kode Kedaluwarsa',
  revoked: 'Dicabut',
}

/** Kode berlaku dari device_pair_codes; tidak ada kode berarti sudah dipakai atau dihapus. */
export function deviceStatus(device: Pick<DeviceRow, 'paired_at' | 'revoked_at'>, codeExpiresAt: string | null, now: Date): DeviceStatus {
  if (device.revoked_at) return 'revoked'
  if (device.paired_at) return 'paired'
  return codeExpiresAt && new Date(codeExpiresAt) > now ? 'waiting' : 'expired'
}

/** Nomor perangkat di struk dan daftar, misalnya K1. */
export const deviceNumber = (number: number) => `K${number}`

/** "ABCDEF" → "ABC-DEF" agar mudah dibaca dan diketik. */
export const formatPairCode = (code: string) => `${code.slice(0, 3)}-${code.slice(3)}`

/** Tanda hubung dan spasi boleh diketik; database juga membersihkannya. */
export const cleanPairCode = (input: string) => input.toUpperCase().replace(/[^A-Z0-9]/g, '')

export const pairCodeLength = 6

export function formatTime(iso: string, timeZone: string, seconds = false) {
  return new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', ...(seconds && { second: '2-digit' }), timeZone }).format(new Date(iso))
}

export function formatDateTime(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone }).format(new Date(iso)) +
    ' ' +
    formatTime(iso, timeZone)
}

/** Data yang disimpan tablet setelah dipasang. Token hanya dikirim sekali oleh server. */
export interface PairedDevice {
  device_id: string
  token: string
  business_id: string
  outlet_id: string
  outlet_code: string
  outlet_name: string
  number: number
  name: string
  is_primary: boolean
}

/** Kunci penyimpanan di tablet. Tahap offline memindahkannya ke IndexedDB bersama antrean. */
export const pairedDeviceKey = 'kontinu.perangkat'
