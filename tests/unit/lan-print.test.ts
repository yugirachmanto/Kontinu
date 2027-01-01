import { afterEach, describe, expect, it, vi } from 'vitest'
import { afterPrint, printJobs, ticketsToPrint, type PrintState } from '../../src/app/kasir/print'
import { newDocument } from '../../src/lib/printing/escpos'
import { isLanIp } from '../../src/lib/printing/lan'

const doc = () => {
  const d = newDocument()
  d.ops.push({ t: 'text', text: 'UJI' })
  return d
}

/** Aplikasi Android tiruan: printer yang IP-nya berakhiran .9 tidak menjawab. */
function fakeWindow(inApp: boolean) {
  const sent: string[] = []
  const bridge = {
    onmessage: null as ((e: { data: string }) => void) | null,
    postMessage(message: string) {
      const job = JSON.parse(message) as { id: string; ip: string }
      sent.push(job.ip)
      queueMicrotask(() => bridge.onmessage!({ data: JSON.stringify({ id: job.id, ok: !job.ip.endsWith('.9') }) }))
    },
  }
  const location = { href: '' }
  vi.stubGlobal('window', { location, ...(inApp ? { KontinuPrinter: bridge } : {}) })
  return { sent, location }
}

afterEach(() => vi.unstubAllGlobals())

describe('cetak printer LAN', () => {
  it('di aplikasi: yang ber-IP lewat LAN, sisanya RawBT, gagal dilaporkan', async () => {
    const { sent, location } = fakeWindow(true)
    const result = await printJobs([
      { doc: doc(), ip: '192.168.1.5', key: 'a' },
      { doc: doc(), ip: '192.168.1.9', key: 'b' },
      { doc: doc(), key: 'c' },
    ])
    expect(sent).toEqual(['192.168.1.5', '192.168.1.9'])
    expect(result.sent.map(j => j.key)).toEqual(['a'])
    expect(result.failed.map(j => j.key)).toEqual(['b'])
    expect(location.href).toMatch(/^rawbt:/)
  })

  it('di peramban biasa: semua lewat RawBT, seperti sebelumnya', async () => {
    const { sent, location } = fakeWindow(false)
    const result = await printJobs([{ doc: doc(), ip: '192.168.1.5' }])
    expect(sent).toEqual([])
    expect(result).toEqual({ sent: [], failed: [] })
    expect(location.href).toMatch(/^rawbt:/)
  })

  it('hanya alamat jaringan lokal', () => {
    expect(['10.0.0.7', '192.168.1.50', '172.16.0.1'].every(isLanIp)).toBe(true)
    expect(['8.8.8.8', '172.32.0.1', '192.168.1.256', 'printer.local', ''].some(isLanIp)).toBe(false)
  })
})

describe('cetak di aplikasi Windows', () => {
  it('semua cetakan lewat aplikasi, dengan perannya; tidak membuka RawBT', async () => {
    const sent: { role: string; name?: string; ip?: string }[] = []
    const location = { href: '' }
    vi.stubGlobal('window', {
      location,
      KontinuWindows: {
        print: async (message: string) => {
          const job = JSON.parse(message) as { role: string; name?: string; ip?: string }
          sent.push({ role: job.role, name: job.name, ip: job.ip })
          return job.role === 'bar' ? { ok: false, error: 'mati' } : { ok: true }
        },
      },
    })
    const result = await printJobs([{ doc: doc() }, { doc: doc(), key: 'dapur', name: 'Dapur', ip: '192.168.1.5' }, { doc: doc(), key: 'bar' }])
    expect(sent).toEqual([
      { role: 'struk', name: undefined, ip: undefined },
      { role: 'dapur', name: 'Dapur', ip: '192.168.1.5' },
      { role: 'bar', name: undefined, ip: undefined },
    ])
    expect(result.sent.map(j => j.key)).toEqual([undefined, 'dapur'])
    expect(result.failed.map(j => j.key)).toEqual(['bar'])
    expect(location.href).toBe('')
  })
})

describe('layar Lunas sesudah cetak', () => {
  const kitchen = ['dapur', 'bar'].map(key => ({ key, doc: doc() }))
  const job = (key: string) => ({ doc: doc(), ip: '192.168.1.5', key, name: key })
  const start: PrintState = { kitchen, kitchenSent: false }

  it('tiket yang sudah sampai tidak dicetak lagi sampai semuanya lengkap', () => {
    const dapur = job('dapur')
    const state = afterPrint(start, [dapur], { sent: [dapur], failed: [] })
    expect(state.kitchenSent).toBe(false)
    expect(ticketsToPrint({ ...state, kitchen }).map(k => k.key)).toEqual(['bar'])
    const bar = job('bar')
    const done = afterPrint(state, [bar], { sent: [bar], failed: [] })
    expect(done.kitchenSent).toBe(true)
    // Sesudah lengkap, Cetak Ulang mencetak semuanya.
    expect(ticketsToPrint({ ...done, kitchen }).map(k => k.key)).toEqual(['dapur', 'bar'])
  })

  it('berhasil mencetak satu tidak menghapus kegagalan yang lain', () => {
    const [dapur, bar] = [job('dapur'), job('bar')]
    const failed = afterPrint(start, [dapur, bar], { sent: [], failed: [dapur, bar] })
    expect(failed.printFailed?.map(f => f.name)).toEqual(['dapur', 'bar'])
    const retry = job('dapur')
    const after = afterPrint(failed, [retry], { sent: [retry], failed: [] })
    expect(after.printFailed?.map(f => f.name)).toEqual(['bar'])
    expect(after.printing).toBe(false)
  })
})
