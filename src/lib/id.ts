/**
 * ID baru (UUID versi 4) untuk shift, penjualan, dan void yang dibuat di perangkat.
 *
 * crypto.randomUUID hanya ada di halaman aman (HTTPS atau localhost). Tablet yang membuka kasir
 * lewat alamat jaringan lokal (http://192.168.x.x) tidak punya fungsi itu, jadi ID dibuat dari
 * crypto.getRandomValues, yang tersedia di semua halaman dan sama acaknya.
 */
export function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6]! & 0x0f) | 0x40 // versi 4
  b[8] = (b[8]! & 0x3f) | 0x80 // varian RFC 4122
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
