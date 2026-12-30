// Printer LAN (Tahap K2). Hanya aplikasi Android Kontinu Kasir yang menyediakan window.KontinuPrinter;
// di peramban biasa objek itu tidak ada dan cetak tetap lewat RawBT.

interface Bridge {
  postMessage: (message: string) => void
  onmessage: ((event: { data: string }) => void) | null
}

const LAN_IP = /^(10(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}|(192\.168|172\.(1[6-9]|2\d|3[01]))(\.(25[0-5]|2[0-4]\d|1?\d?\d)){2})$/

/** Alamat yang diterima: IPv4 jaringan lokal (sama dengan aturan database dan aplikasi). */
export const isLanIp = (ip: string) => LAN_IP.test(ip)

const bridge = () => (typeof window === 'undefined' ? undefined : (window as { KontinuPrinter?: Bridge }).KontinuPrinter)

export const hasLanBridge = () => bridge() !== undefined

const waiting = new Map<string, (error: string | null) => void>()
let count = 0

/** Kirim byte ESC/POS ke satu printer; melempar bila tidak sampai. */
export function sendLan(ip: string, data: string, timeout = 15_000): Promise<void> {
  const target = bridge()
  if (!target) return Promise.reject(new Error('Aplikasi Kontinu Kasir tidak tersedia.'))
  target.onmessage = event => {
    const reply = JSON.parse(event.data) as { id: string; ok: boolean; error?: string }
    waiting.get(reply.id)?.(reply.ok ? null : (reply.error ?? 'Printer tidak menjawab.'))
  }
  const id = `${Date.now()}-${++count}`
  return new Promise((resolve, reject) => {
    const done = (error: string | null) => {
      clearTimeout(timer)
      waiting.delete(id)
      if (error) reject(new Error(error))
      else resolve()
    }
    const timer = setTimeout(() => done('Printer tidak menjawab.'), timeout)
    waiting.set(id, done)
    target.postMessage(JSON.stringify({ id, ip, port: 9100, data }))
  })
}
