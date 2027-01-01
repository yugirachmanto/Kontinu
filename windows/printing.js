// Logika cetak aplikasi Windows. Tanpa Electron supaya bisa diuji langsung.
const net = require('node:net')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFile } = require('node:child_process')

const LAN_IP = /^(10(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}|(192\.168|172\.(1[6-9]|2\d|3[01]))(\.(25[0-5]|2[0-4]\d|1?\d?\d)){2})$/
const COM_PORT = /^COM\d{1,3}$/
const BAUDS = [9600, 19200, 38400, 57600, 115200]

/** Alamat IPv4 jaringan lokal saja, sama dengan aplikasi Android dan database. */
const isLanIp = ip => typeof ip === 'string' && LAN_IP.test(ip)

/** Pilihan sambungan yang sah dari pengaturan; selain itu null (ikut pengaturan Kontinu). */
function cleanTarget(target) {
  if (target?.type === 'windows' && typeof target.name === 'string' && target.name) return { type: 'windows', name: target.name }
  if (target?.type === 'com' && COM_PORT.test(target.port)) return { type: 'com', port: target.port, baud: BAUDS.includes(target.baud) ? target.baud : 9600 }
  if (target?.type === 'lan' && isLanIp(target.ip)) return { type: 'lan', ip: target.ip }
  return null
}

/**
 * Tujuan satu cetakan. Struk: pilihan di device, lalu IP dari Kontinu. Tiket stall: pilihan
 * stall itu, IP dari Kontinu, pilihan Tiket Dapur, terakhir printer struk (device satu printer).
 */
function resolveTarget(targets, job) {
  const own = cleanTarget(targets?.[job.role])
  if (own) return own
  if (isLanIp(job.ip)) return { type: 'lan', ip: job.ip }
  if (job.role === 'struk') return null
  return cleanTarget(targets?.tiket) ?? cleanTarget(targets?.struk)
}

function sendLan(ip, data, port = 9100, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: ip, port })
    socket.setTimeout(timeout)
    socket.once('timeout', () => socket.destroy(new Error('Printer tidak menjawab.')))
    socket.once('error', reject)
    socket.once('connect', () => socket.end(data, () => resolve()))
  })
}

// Skrip dikirim sebagai -Command, dan nama printer atau port lewat variabel lingkungan:
// tidak ada teks pengaturan yang ikut ditafsirkan sebagai perintah.
const script = name => fs.readFileSync(path.join(__dirname, name), 'utf8')

function powershell(scriptName, env) {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script(scriptName)],
      { env: { ...process.env, ...env }, timeout: 12_000, windowsHide: true },
      (error, stdout, stderr) => (error ? reject(new Error(stderr.trim() || 'Printer tidak menjawab.')) : resolve(stdout)),
    )
  })
}

async function withFile(data, run) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'kontinu-'))
  const file = path.join(dir, 'cetak.bin')
  try {
    await fs.promises.writeFile(file, data)
    await run(file)
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true })
  }
}

/** Kirim byte ESC/POS ke satu tujuan; melempar bila tidak terkirim. */
function send(target, data) {
  if (target.type === 'lan') return sendLan(target.ip, data)
  return withFile(data, file =>
    target.type === 'windows'
      ? powershell('raw-print.ps1', { KONTINU_FILE: file, KONTINU_PRINTER: target.name })
      : powershell('com-print.ps1', { KONTINU_FILE: file, KONTINU_PORT: target.port, KONTINU_BAUD: String(target.baud) }),
  )
}

async function comPorts() {
  const out = await powershell('com-ports.ps1', {})
  return out.split(/\r?\n/).map(s => s.trim()).filter(s => COM_PORT.test(s))
}

module.exports = { BAUDS, isLanIp, cleanTarget, resolveTarget, send, sendLan, comPorts }
