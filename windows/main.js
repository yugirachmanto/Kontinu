// Pembungkus kasir Kontinu untuk Windows. Halaman web yang sama, ditambah window.KontinuWindows
// untuk mencetak ke printer LAN, printer Windows, atau port COM.
const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { BAUDS, cleanTarget, resolveTarget, send, comPorts } = require('./printing')

const BASE = new URL(process.env.KONTINU_URL || 'https://kontinu-pos.vercel.app')
const SETTINGS_PAGE = path.join(__dirname, 'settings.html')

let cashier
let settings
// Satu antrean supaya tiket ke printer yang sama tidak bertumpuk.
let queue = Promise.resolve()

const configFile = () => path.join(app.getPath('userData'), 'printer.json')

function loadConfig() {
  try {
    const saved = JSON.parse(fs.readFileSync(configFile(), 'utf8'))
    return { targets: saved.targets ?? {}, roles: saved.roles ?? {} }
  } catch {
    return { targets: {}, roles: {} }
  }
}

const saveConfig = config => fs.writeFileSync(configFile(), JSON.stringify(config, null, 2))

const ownPage = url => {
  try {
    return new URL(url).origin === BASE.origin
  } catch {
    return false
  }
}

const openOutside = url => {
  if (/^(https?|mailto|tel):/i.test(url)) void shell.openExternal(url)
}

/** Nama stall yang pernah mencetak, supaya bisa dipilihkan printer sendiri di pengaturan. */
function remember(config, job) {
  if (['struk', 'tes'].includes(job.role) || !job.name || config.roles[job.role] === job.name) return
  config.roles[job.role] = job.name
  saveConfig(config)
}

async function printJob(message) {
  const job = JSON.parse(message)
  if (typeof job.role !== 'string' || typeof job.data !== 'string') throw new Error('Cetakan tidak dikenali.')
  const config = loadConfig()
  remember(config, job)
  const target = resolveTarget(config.targets, job)
  if (!target) throw new Error('Printer belum diatur. Buka menu Printer di aplikasi ini.')
  await send(target, Buffer.from(job.data, 'base64'))
}

const enqueue = task => {
  const result = queue.then(task)
  queue = result.catch(() => {})
  return result
}

const reply = promise => promise.then(() => ({ ok: true }), error => ({ ok: false, error: error.message }))

// Hanya halaman Kontinu yang boleh mencetak, dan hanya jendela pengaturan yang boleh mengubah printer.
const fromCashier = event => event.sender === cashier?.webContents && ownPage(event.senderFrame?.url)
const fromSettings = event => event.sender === settings?.webContents

ipcMain.handle('print', (event, message) => (fromCashier(event) ? reply(enqueue(() => printJob(message))) : { ok: false, error: 'Ditolak.' }))

ipcMain.handle('settings:load', async event => {
  if (!fromSettings(event)) return null
  const printers = await event.sender.getPrintersAsync()
  return { ...loadConfig(), printers: printers.map(p => p.name), ports: await comPorts().catch(() => []), bauds: BAUDS }
})

ipcMain.handle('settings:save', (event, targets) => {
  if (!fromSettings(event)) return false
  const clean = Object.fromEntries(Object.entries(targets ?? {}).flatMap(([role, t]) => (cleanTarget(t) ? [[role, cleanTarget(t)]] : [])))
  saveConfig({ ...loadConfig(), targets: clean })
  return true
})

ipcMain.handle('settings:test', (event, target) => {
  const clean = cleanTarget(target)
  if (!fromSettings(event) || !clean) return { ok: false, error: 'Pilih printer dan isiannya dulu.' }
  // Teks polos, maju kertas, lalu potong. Printer tanpa pemotong mengabaikan perintah terakhir.
  const data = Buffer.concat([Buffer.from([0x1b, 0x40]), Buffer.from('TES CETAK KONTINU\n\n\n\n', 'ascii'), Buffer.from([0x1d, 0x56, 0x42, 0x00])])
  return reply(enqueue(() => send(clean, data)))
})

function openSettings() {
  if (settings) return settings.focus()
  settings = new BrowserWindow({
    width: 560,
    height: 640,
    parent: cashier,
    title: 'Printer',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'settings-preload.js') },
  })
  settings.removeMenu()
  settings.on('closed', () => (settings = undefined))
  void settings.loadFile(SETTINGS_PAGE)
}

function createCashier() {
  cashier = new BrowserWindow({
    width: 1280,
    height: 800,
    title: 'Kontinu Kasir',
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  })
  cashier.maximize()
  const web = cashier.webContents
  web.on('will-navigate', (event, url) => {
    if (ownPage(url)) return
    event.preventDefault()
    openOutside(url)
  })
  web.setWindowOpenHandler(({ url }) => {
    if (ownPage(url)) return { action: 'allow' }
    openOutside(url)
    return { action: 'deny' }
  })
  web.on('did-fail-load', (_event, code, _description, url, isMainFrame) => {
    // -3: navigasi dibatalkan, bukan gagal.
    if (!isMainFrame || code === -3) return
    const again = dialog.showMessageBoxSync(cashier, {
      type: 'warning',
      message: 'Kontinu tidak bisa dibuka.',
      detail: 'Periksa koneksi internet, lalu coba lagi.',
      buttons: ['Coba Lagi', 'Tutup'],
    })
    if (again === 0) void cashier.loadURL(url)
  })
  cashier.on('closed', () => app.quit())
  void cashier.loadURL(new URL('/kasir', BASE).href)
}

const menu = Menu.buildFromTemplate([
  { label: 'Printer', click: openSettings },
  { label: 'Muat Ulang', accelerator: 'F5', click: () => cashier?.webContents.reload() },
  { label: 'Layar Penuh', accelerator: 'F11', click: () => cashier?.setFullScreen(!cashier.isFullScreen()) },
])

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    cashier?.restore()
    cashier?.focus()
  })
  void app.whenReady().then(() => {
    Menu.setApplicationMenu(menu)
    createCashier()
  })
  app.on('window-all-closed', () => app.quit())
}
