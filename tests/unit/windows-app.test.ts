import net from 'node:net'
import { describe, expect, it } from 'vitest'
import { cleanTarget, resolveTarget, send, sendLan } from '../../windows/printing.js'

const usb = { type: 'windows', name: 'POS-80' }
const com = { type: 'com', port: 'COM3', baud: 9600 }

describe('aplikasi Windows: tujuan cetak', () => {
  it('struk: pilihan device, lalu alamat dari Kontinu; tanpa keduanya tidak dikirim', () => {
    expect(resolveTarget({ struk: usb }, { role: 'struk', ip: '192.168.1.5' })).toEqual(usb)
    expect(resolveTarget({}, { role: 'struk', ip: '192.168.1.5' })).toEqual({ type: 'lan', ip: '192.168.1.5' })
    expect(resolveTarget({ tiket: com }, { role: 'struk' })).toBeNull()
  })

  it('tiket stall: pilihan stall, alamat, Tiket Dapur, lalu printer struk', () => {
    const job = { role: 'dapur', ip: '192.168.1.6' }
    expect(resolveTarget({ dapur: com, tiket: usb }, job)).toEqual(com)
    expect(resolveTarget({ tiket: usb }, job)).toEqual({ type: 'lan', ip: '192.168.1.6' })
    expect(resolveTarget({ tiket: com, struk: usb }, { role: 'dapur' })).toEqual(com)
    expect(resolveTarget({ struk: usb }, { role: 'dapur' })).toEqual(usb)
    expect(resolveTarget({}, { role: 'dapur' })).toBeNull()
  })

  it('pengaturan yang tidak sah diabaikan', () => {
    expect(cleanTarget({ type: 'com', port: 'COM3; calc', baud: 9600 })).toBeNull()
    expect(cleanTarget({ type: 'com', port: 'COM3', baud: 1 })).toEqual(com)
    expect(cleanTarget({ type: 'lan', ip: '8.8.8.8' })).toBeNull()
    expect(cleanTarget({ type: 'windows', name: '' })).toBeNull()
  })
})

describe('aplikasi Windows: kirim', () => {
  it('printer LAN menerima byte apa adanya', async () => {
    const data = Buffer.from([0x1b, 0x40, 65, 10])
    let received = Buffer.alloc(0)
    const server = net.createServer(socket => socket.on('data', chunk => (received = Buffer.concat([received, Buffer.from(chunk)]))))
    const closed = new Promise<void>(resolve => server.on('connection', socket => socket.on('end', () => resolve())))
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    try {
      await sendLan('127.0.0.1', data, (server.address() as net.AddressInfo).port)
      await closed
      expect(received).toEqual(data)
    } finally {
      server.close()
    }
  })

  // Skrip PowerShell sungguhan, tanpa mencetak apa pun: printer dan port yang tidak ada harus gagal.
  it.runIf(process.platform === 'win32')('printer Windows atau port yang tidak ada dilaporkan gagal', async () => {
    const data = Buffer.from('x')
    await expect(send({ type: 'windows', name: 'Kontinu Tidak Ada' }, data)).rejects.toThrow(/printer name is invalid|1801|Exception/i)
    await expect(send({ type: 'com', port: 'COM250', baud: 9600 }, data)).rejects.toThrow(/COM250/)
  }, 60_000)
})
