// Cetak langsung dari aplikasi Kontinu Kasir (Tahap K2). Android menyediakan window.KontinuPrinter
// (printer LAN); Windows menyediakan window.KontinuWindows (LAN, printer Windows, atau port COM,
// dipilih di aplikasinya). Di peramban biasa keduanya tidak ada dan cetak tetap lewat RawBT.

interface Bridge {
  postMessage: (message: string) => void
  onmessage: ((event: { data: string }) => void) | null
}

const LAN_IP = /^(10(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}|(192\.168|172\.(1[6-9]|2\d|3[01]))(\.(25[0-5]|2[0-4]\d|1?\d?\d)){2})$/

/** Alamat yang diterima: IPv4 jaringan lokal (sama dengan aturan database dan aplikasi). */
export const isLanIp = (ip: string) => LAN_IP.test(ip)

const bridge = () => (typeof window === 'undefined' ? undefined : (window as { KontinuPrinter?: Bridge }).KontinuPrinter)

interface WindowsBridge {
  print: (message: string) => Promise<{ ok: boolean; error?: string }>
}

const windowsBridge = () => (typeof window === 'undefined' ? undefined : (window as { KontinuWindows?: WindowsBridge }).KontinuWindows)

export const hasLanBridge = () => bridge() !== undefined

/** Aplikasi Windows: tidak ada RawBT, jadi semua cetakan lewat aplikasinya. */
export const isWindowsApp = () => windowsBridge() !== undefined

/** Cetakan ini dikirim langsung (hasilnya diketahui), bukan lewat RawBT. */
export const canDirect = (ip?: string | null) => isWindowsApp() || (hasLanBridge() && Boolean(ip))

/** Tujuan cetakan: peran dipakai aplikasi Windows untuk memilih printer. */
export interface PrintRoute {
  ip?: string | null
  role: string
  name?: string
}

/** Kirim lewat aplikasi yang sedang dipakai; melempar bila tidak sampai. */
export async function sendDirect(route: PrintRoute, data: string, timeout = 15_000): Promise<void> {
  const target = windowsBridge()
  if (!target) return sendLan(route.ip ?? '', data, timeout)
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Printer tidak menjawab.')), timeout)
  })
  try {
    const reply = await Promise.race([target.print(JSON.stringify({ role: route.role, name: route.name, ip: route.ip ?? undefined, data })), late])
    if (!reply.ok) throw new Error(reply.error ?? 'Printer tidak menjawab.')
  } finally {
    clearTimeout(timer)
  }
}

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
